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

struct PendingOutput {
    id: u64,
    expected: usize,
    written: usize,
    format: FileFormat,
    file: std::fs::File,
}

#[derive(Default)]
struct OutputState {
    sequence: AtomicU64,
    pending: Mutex<Option<PendingOutput>>,
}

#[derive(Serialize)]
struct SelectedInput {
    index: usize,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum InputKind {
    Pdf,
    Image,
    Any,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum FileFormat {
    Pdf,
    Png,
    Jpeg,
    Webp,
    Text,
    Markdown,
    Csv,
    Html,
    Srt,
    Vtt,
    Svg,
    Zip,
    Pptx,
    Xlsx,
    Docx,
    Gif,
    Wav,
    Webm,
    Mp3,
    M4a,
    Mp4,
    Flac,
}

impl FileFormat {
    fn filter(self) -> (&'static str, &'static str) {
        match self {
            Self::Pdf => ("PDF", "pdf"),
            Self::Png => ("PNG", "png"),
            Self::Jpeg => ("JPEG", "jpg"),
            Self::Webp => ("WebP", "webp"),
            Self::Text => ("Text", "txt"),
            Self::Markdown => ("Markdown", "md"),
            Self::Csv => ("CSV", "csv"),
            Self::Html => ("HTML", "html"),
            Self::Srt => ("SubRip", "srt"),
            Self::Vtt => ("WebVTT", "vtt"),
            Self::Svg => ("SVG", "svg"),
            Self::Zip => ("ZIP", "zip"),
            Self::Pptx => ("PowerPoint", "pptx"),
            Self::Xlsx => ("Excel", "xlsx"),
            Self::Docx => ("Word", "docx"),
            Self::Gif => ("GIF", "gif"),
            Self::Wav => ("WAV", "wav"),
            Self::Webm => ("WebM", "webm"),
            Self::Mp3 => ("MP3", "mp3"),
            Self::M4a => ("M4A", "m4a"),
            Self::Mp4 => ("MP4", "mp4"),
            Self::Flac => ("FLAC", "flac"),
        }
    }

    fn matches(self, bytes: &[u8]) -> bool {
        match self {
            Self::Pdf => bytes.starts_with(b"%PDF-"),
            Self::Png => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            Self::Jpeg => bytes.starts_with(b"\xff\xd8\xff"),
            Self::Webp => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
            Self::Text | Self::Markdown | Self::Csv | Self::Html | Self::Srt | Self::Vtt | Self::Svg => !bytes.contains(&0),
            Self::Zip | Self::Pptx | Self::Xlsx | Self::Docx => bytes.starts_with(b"PK\x03\x04"),
            Self::Gif => bytes.starts_with(b"GIF89a") || bytes.starts_with(b"GIF87a"),
            Self::Wav => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE"),
            Self::Webm => bytes.starts_with(b"\x1a\x45\xdf\xa3"),
            Self::Mp3 => bytes.starts_with(b"ID3") || (bytes.first() == Some(&0xff) && bytes.get(1).is_some_and(|b| b & 0xe0 == 0xe0)),
            Self::M4a | Self::Mp4 => bytes.get(4..8) == Some(b"ftyp"),
            Self::Flac => bytes.starts_with(b"fLaC"),
        }
    }

    fn minimum_size(self) -> usize {
        match self {
            Self::Text | Self::Markdown | Self::Csv | Self::Html | Self::Srt | Self::Vtt | Self::Svg => 1,
            Self::Pdf => 5,
            Self::Png => 8,
            Self::Jpeg => 3,
            Self::Webp | Self::Wav => 12,
            Self::Zip | Self::Pptx | Self::Xlsx | Self::Docx | Self::Webm => 4,
            Self::Gif => 6,
            Self::Mp3 => 3,
            Self::M4a | Self::Mp4 => 8,
            Self::Flac => 4,
        }
    }
}

fn input_name(file: &FilePath, index: usize, kind: &InputKind) -> String {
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
                let suffix = name.rsplit_once('.')?.1.to_ascii_lowercase();
                (matches!(kind, InputKind::Any)
                    || ["pdf", "png", "jpg", "jpeg", "webp"].contains(&suffix.as_str()))
                    .then(|| name.to_owned())
            }),
    };
    name.unwrap_or_else(|| {
        format!(
            "{} {}",
            match kind {
                InputKind::Pdf => "PDF",
                InputKind::Image => "图片",
                InputKind::Any => "文件",
            },
            index + 1
        )
    })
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

#[cfg(target_os = "android")]
struct WorkspaceHandle(tauri::plugin::PluginHandle<tauri::Wry>);

#[tauri::command]
async fn mobile_workspace(app: AppHandle, operation: String, payload: String) -> Result<String, String> {
    if payload.len() > 4 * 1024 * 1024 {
        return Err("工作区数据超出大小限制".into());
    }
    #[cfg(target_os = "android")]
    {
        #[derive(Serialize)]
        struct WorkspaceRequest {
            operation: String,
            payload: String,
        }
        #[derive(Deserialize)]
        struct WorkspaceResult {
            value: String,
        }
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<WorkspaceHandle>()
                .0
                .run_mobile_plugin::<WorkspaceResult>("request", WorkspaceRequest { operation, payload })
                .map(|result| result.value)
                .map_err(|error| error.to_string())
        })
        .await
        .map_err(|_| "工作区操作已中断")?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, operation, payload);
        Err("工作区需要 Android 系统授权".into())
    }
}

#[tauri::command]
async fn pick_file_inputs(
    app: AppHandle,
    selection: State<'_, InputSelection>,
    multiple: bool,
    kind: InputKind,
) -> Result<Vec<SelectedInput>, String> {
    let dialog = app.dialog().file();
    let dialog = match kind {
        InputKind::Pdf => dialog.add_filter("PDF", &["pdf"]),
        InputKind::Image => dialog.add_filter("图片", &["png", "jpg", "jpeg", "webp"]),
        InputKind::Any => dialog,
    };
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
        return Err("最多选择 10 个文件".into());
    }

    let inputs = files
        .iter()
        .enumerate()
        .map(|(index, file)| SelectedInput {
            index,
            name: input_name(file, index, &kind),
        })
        .collect();
    *selection.0.lock().map_err(|_| "文件选择不可用")? = files;
    Ok(inputs)
}

#[tauri::command]
async fn read_file_input(
    app: AppHandle,
    selection: State<'_, InputSelection>,
    index: usize,
    max_bytes: usize,
    kind: InputKind,
) -> Result<Response, String> {
    if max_bytes == 0 || max_bytes > MAX_TOTAL_BYTES {
        return Err("无效的文件大小限制".into());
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
            .map_err(|_| "无法读取所选文件")?;
        let mut bytes = Vec::new();
        input
            .take(max_bytes as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "文件读取失败")?;
        if bytes.len() > max_bytes {
            return Err("所选文件超出大小限制".into());
        }
        let valid = match kind {
            InputKind::Pdf => FileFormat::Pdf.matches(&bytes),
            InputKind::Image => [FileFormat::Png, FileFormat::Jpeg, FileFormat::Webp]
                .iter()
                .any(|format| format.matches(&bytes)),
            InputKind::Any => true,
        };
        if !valid {
            return Err("文件内容与支持的格式不符".into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| "读取任务中断")?
}

#[tauri::command]
fn begin_file_output(
    app: AppHandle,
    state: State<'_, OutputState>,
    total_bytes: usize,
    format: FileFormat,
) -> Result<u64, String> {
    if !(format.minimum_size()..=MAX_TOTAL_BYTES).contains(&total_bytes) {
        return Err("输出文件超出大小限制".into());
    }
    let cache = app.path().app_cache_dir().map_err(|_| "无法定位缓存目录")?;
    std::fs::create_dir_all(&cache).map_err(|_| "无法创建缓存目录")?;
    let file = tempfile::tempfile_in(cache).map_err(|_| "无法创建结果缓存")?;
    let id = state.sequence.fetch_add(1, Ordering::Relaxed) + 1;
    let mut pending = state.pending.lock().map_err(|_| "结果缓存不可用")?;
    if pending.is_some() {
        return Err("另一项保存正在进行".into());
    }
    *pending = Some(PendingOutput {
        id,
        expected: total_bytes,
        written: 0,
        format,
        file,
    });
    Ok(id)
}

#[tauri::command]
fn append_file_output(
    state: State<'_, OutputState>,
    id: u64,
    offset: usize,
    encoded: String,
) -> Result<(), String> {
    if encoded.len() > MAX_CHUNK_BYTES.div_ceil(3) * 4 {
        return Err("分块超出大小限制".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| "无效的文件分块")?;
    let mut pending = state.pending.lock().map_err(|_| "结果缓存不可用")?;
    let output = pending
        .as_mut()
        .filter(|output| output.id == id)
        .ok_or("输出会话已失效")?;
    if bytes.is_empty()
        || bytes.len() > MAX_CHUNK_BYTES
        || offset != output.written
        || bytes.len() > output.expected - output.written
        || (offset == 0 && !output.format.matches(&bytes))
    {
        return Err("输出数据无效或顺序错误".into());
    }
    output
        .file
        .write_all(&bytes)
        .map_err(|_| "写入文件缓存失败")?;
    output.written += bytes.len();
    Ok(())
}

#[tauri::command]
fn abort_file_output(state: State<'_, OutputState>, id: u64) {
    if let Ok(mut pending) = state.pending.lock() {
        if pending.as_ref().is_some_and(|output| output.id == id) {
            *pending = None;
        }
    }
}

#[tauri::command]
async fn finish_file_output(
    app: AppHandle,
    state: State<'_, OutputState>,
    id: u64,
    name: String,
) -> Result<bool, String> {
    if !(1..=64).contains(&name.len())
        || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("无效的输出文件名".into());
    }
    let mut output = {
        let mut pending = state.pending.lock().map_err(|_| "结果缓存不可用")?;
        if !pending
            .as_ref()
            .is_some_and(|output| output.id == id && output.written == output.expected)
        {
            return Err("输出数据不完整".into());
        }
        pending.take().ok_or("输出会话已失效")?
    };
    tauri::async_runtime::spawn_blocking(move || {
        output.file.rewind().map_err(|_| "无法读取结果缓存")?;
        let (label, extension) = output.format.filter();
        let destination = app
            .dialog()
            .file()
            .add_filter(label, &[extension])
            .set_file_name(format!("{name}.{extension}"))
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
            return Err("保存内容不完整".into());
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
    #[cfg(target_os = "android")]
    let app = app.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("workspace")
            .setup(|app, api| {
                app.manage(WorkspaceHandle(
                    api.register_android_plugin("com.toolknit.android", "WorkspacePlugin")?,
                ));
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
            mobile_workspace,
            pick_file_inputs,
            read_file_input,
            begin_file_output,
            append_file_output,
            abort_file_output,
            finish_file_output
        ])
        .run(tauri::generate_context!())
        .expect("error while running ToolKnit Android");
}
