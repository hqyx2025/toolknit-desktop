use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Seek, Write},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use tauri::{ipc::Response, AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_fs::{FsExt, OpenOptions};

const MAX_TOTAL_BYTES: usize = 32 * 1024 * 1024;
const MAX_FILES: usize = 10;
const MAX_CHUNK_BYTES: usize = 512 * 1024;

#[derive(Default)]
struct InputSelection(Mutex<Vec<FilePath>>);

struct PendingPdf {
    id: u64,
    expected: usize,
    written: usize,
    file: std::fs::File,
}

#[derive(Default)]
struct OutputState {
    sequence: AtomicU64,
    pending: Mutex<Option<PendingPdf>>,
}

#[derive(Serialize)]
struct SelectedInput {
    index: usize,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum PdfTool {
    PdfMerge,
    PdfSplit,
    PdfRotate,
}

impl PdfTool {
    fn output_name(&self) -> &'static str {
        match self {
            Self::PdfMerge => "ToolKnit-merged.pdf",
            Self::PdfSplit => "ToolKnit-pages.pdf",
            Self::PdfRotate => "ToolKnit-rotated.pdf",
        }
    }
}

fn input_name(file: &FilePath, index: usize) -> String {
    let name = match file {
        FilePath::Path(path) => path
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_owned),
        FilePath::Url(url) => url
            .path_segments()
            .and_then(|mut parts| parts.next_back())
            .and_then(|part| {
                let decoded = percent_encoding::percent_decode_str(part).decode_utf8_lossy();
                let name = decoded.rsplit('/').next()?;
                name.to_ascii_lowercase()
                    .ends_with(".pdf")
                    .then(|| name.to_owned())
            }),
    };
    name.unwrap_or_else(|| format!("PDF {}", index + 1))
}

#[tauri::command]
fn runtime_probe() -> &'static str {
    std::env::consts::OS
}

#[tauri::command]
async fn set_system_appearance(app: AppHandle, light: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            #[derive(Serialize)]
            struct Appearance {
                light: bool,
            }

            app.state::<tauri::plugin::PluginHandle<tauri::Wry>>()
                .run_mobile_plugin::<()>("setSystemBars", Appearance { light })
                .map_err(|_| "无法切换系统栏主题".to_owned())
        })
        .await
        .map_err(|_| "主题切换已中断")?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, light);
        Ok(())
    }
}

#[tauri::command]
async fn pick_pdf_inputs(
    app: AppHandle,
    selection: State<'_, InputSelection>,
    multiple: bool,
) -> Result<Vec<SelectedInput>, String> {
    let dialog = app.dialog().file().add_filter("PDF", &["pdf"]);
    let files = tauri::async_runtime::spawn_blocking(move || {
        if multiple {
            dialog.blocking_pick_files()
        } else {
            dialog.blocking_pick_file().map(|file| vec![file])
        }
    })
    .await
    .map_err(|_| "无法打开文件选择器")?;
    let Some(files) = files else {
        return Ok(Vec::new());
    };
    if files.len() > MAX_FILES {
        return Err("最多选择 10 个 PDF".into());
    }

    let inputs = files
        .iter()
        .enumerate()
        .map(|(index, file)| SelectedInput {
            index,
            name: input_name(file, index),
        })
        .collect();
    *selection.0.lock().map_err(|_| "文件选择不可用")? = files;
    Ok(inputs)
}

#[tauri::command]
async fn read_pdf_input(
    app: AppHandle,
    selection: State<'_, InputSelection>,
    index: usize,
    max_bytes: usize,
) -> Result<Response, String> {
    if max_bytes == 0 || max_bytes > MAX_TOTAL_BYTES {
        return Err("无效的 PDF 大小限制".into());
    }
    let file = selection
        .0
        .lock()
        .map_err(|_| "文件选择不可用")?
        .get(index)
        .cloned()
        .ok_or("文件已失效，请重新选择")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut options = OpenOptions::new();
        options.read(true);
        let input = app
            .fs()
            .open(file, options)
            .map_err(|_| "无法读取所选 PDF")?;
        let mut bytes = Vec::new();
        input
            .take(max_bytes as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "PDF 读取失败")?;
        if bytes.len() > max_bytes {
            return Err("所选 PDF 超出试验版大小限制".into());
        }
        if !bytes.starts_with(b"%PDF-") {
            return Err("所选文件不是有效的 PDF".into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| "读取任务中断")?
}

#[tauri::command]
fn begin_pdf_output(
    app: AppHandle,
    state: State<'_, OutputState>,
    total_bytes: usize,
) -> Result<u64, String> {
    if !(5..=MAX_TOTAL_BYTES).contains(&total_bytes) {
        return Err("PDF 输出超出试验版大小限制".into());
    }
    let cache = app.path().app_cache_dir().map_err(|_| "无法定位缓存目录")?;
    std::fs::create_dir_all(&cache).map_err(|_| "无法创建缓存目录")?;
    let file = tempfile::tempfile_in(cache).map_err(|_| "无法创建结果缓存")?;
    let id = state.sequence.fetch_add(1, Ordering::Relaxed) + 1;
    *state.pending.lock().map_err(|_| "结果缓存不可用")? = Some(PendingPdf {
        id,
        expected: total_bytes,
        written: 0,
        file,
    });
    Ok(id)
}

#[tauri::command]
fn append_pdf_output(
    state: State<'_, OutputState>,
    id: u64,
    offset: usize,
    encoded: String,
) -> Result<(), String> {
    if encoded.len() > MAX_CHUNK_BYTES.div_ceil(3) * 4 {
        return Err("PDF 分块超出大小限制".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| "无效的 PDF 分块")?;
    let mut pending = state.pending.lock().map_err(|_| "结果缓存不可用")?;
    let output = pending
        .as_mut()
        .filter(|output| output.id == id)
        .ok_or("输出会话已失效")?;
    if bytes.is_empty()
        || bytes.len() > MAX_CHUNK_BYTES
        || offset != output.written
        || bytes.len() > output.expected - output.written
        || (offset == 0 && !bytes.starts_with(b"%PDF-"))
    {
        return Err("PDF 输出数据无效或顺序错误".into());
    }
    output
        .file
        .write_all(&bytes)
        .map_err(|_| "写入 PDF 缓存失败")?;
    output.written += bytes.len();
    Ok(())
}

#[tauri::command]
fn abort_pdf_output(state: State<'_, OutputState>, id: u64) {
    if let Ok(mut pending) = state.pending.lock() {
        if pending.as_ref().is_some_and(|output| output.id == id) {
            *pending = None;
        }
    }
}

#[tauri::command]
async fn finish_pdf_output(
    app: AppHandle,
    state: State<'_, OutputState>,
    id: u64,
    tool: PdfTool,
) -> Result<bool, String> {
    let mut output = {
        let mut pending = state.pending.lock().map_err(|_| "结果缓存不可用")?;
        if !pending
            .as_ref()
            .is_some_and(|output| output.id == id && output.written == output.expected)
        {
            return Err("PDF 输出数据不完整".into());
        }
        pending.take().ok_or("输出会话已失效")?
    };
    tauri::async_runtime::spawn_blocking(move || {
        output.file.rewind().map_err(|_| "无法读取结果缓存")?;
        let destination = app
            .dialog()
            .file()
            .add_filter("PDF", &["pdf"])
            .set_file_name(tool.output_name())
            .blocking_save_file();
        let Some(destination) = destination else {
            return Ok(false);
        };
        let mut options = OpenOptions::new();
        options.write(true).truncate(true).create(true);
        let mut file = app
            .fs()
            .open(destination, options)
            .map_err(|_| "无法打开保存位置")?;
        let saved =
            std::io::copy(&mut output.file, &mut file).map_err(|_| "保存失败，请检查存储空间")?;
        if saved != output.expected as u64 {
            return Err("PDF 保存内容不完整".into());
        }
        file.flush().map_err(|_| "保存失败")?;
        Ok(true)
    })
    .await
    .map_err(|_| "保存任务中断")?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let app = app.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("appearance")
            .setup(|app, api| {
                app.manage(
                    api.register_android_plugin("com.toolknit.android", "AppearancePlugin")?,
                );
                Ok(())
            })
            .build(),
    );
    app.plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(InputSelection::default())
        .manage(OutputState::default())
        .invoke_handler(tauri::generate_handler![
            runtime_probe,
            set_system_appearance,
            pick_pdf_inputs,
            read_pdf_input,
            begin_pdf_output,
            append_pdf_output,
            abort_pdf_output,
            finish_pdf_output
        ])
        .run(tauri::generate_context!())
        .expect("error while running ToolKnit Android");
}
