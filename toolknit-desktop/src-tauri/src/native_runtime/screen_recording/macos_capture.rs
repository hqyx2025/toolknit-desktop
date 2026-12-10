use super::{
    diagnostics, format::Codec, history, trace, AudioOptions, Phase, Quality, RecordingOptions,
    RecordingState, RecordingTimeline, Rect, Region, Source, VideoOutput,
};
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicI32, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
#[cfg(target_os = "macos")]
use tauri::Manager;
use tauri::{Monitor, WebviewWindow};

fn monitor_bounds(monitor: &Monitor) -> Rect {
    // AVFoundation captures the complete display surface, including the menu bar.
    // Tauri reports monitor positions and sizes in physical pixels, matching the
    // coordinates returned by the screenshot region picker.
    let position = monitor.position();
    let size = monitor.size();
    Rect {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    }
}

pub(super) fn display_id(bounds: &Rect) -> String {
    format!(
        "monitor:{}:{}:{}:{}",
        bounds.x, bounds.y, bounds.width, bounds.height
    )
}

pub(super) fn sources(window: &WebviewWindow) -> Result<Vec<Source>, &'static str> {
    let monitors = window.available_monitors().map_err(|_| "sourcesFailed")?;
    if monitors.is_empty() {
        return Err("sourcesFailed");
    }
    Ok(monitors
        .iter()
        .map(|monitor| {
            let bounds = monitor_bounds(monitor);
            Source {
                id: display_id(&bounds),
                kind: "monitor",
                title: monitor
                    .name()
                    .cloned()
                    .unwrap_or_else(|| "Display".to_owned()),
                width: Some(bounds.width),
                height: Some(bounds.height),
            }
        })
        .collect())
}

fn output_arguments(output: VideoOutput, quality: Quality) -> Vec<&'static str> {
    let crf = match quality {
        Quality::Compact => "25",
        Quality::Standard => "20",
        Quality::High => "17",
    };
    let codec = match output.codec {
        Codec::H264 => "libx264",
        Codec::Hevc => "libx265",
        Codec::Av1 => "libaom-av1",
        Codec::Vp9 => "libvpx-vp9",
    };
    // Existing output selection is honored. Encoder availability is checked before start.
    let mut args = vec!["-c:v", codec, "-preset", "veryfast", "-crf", crf];
    args.extend_from_slice(output.mux_args());
    args
}

fn permission_failure(stderr: &str) -> bool {
    [
        "permission",
        "not authorized",
        "not permitted",
        "screen recording",
    ]
    .iter()
    .any(|marker| stderr.contains(marker))
}

fn read_stderr_tail(mut stream: impl std::io::Read) -> String {
    const MAX_STDERR_BYTES: usize = 16 * 1024;
    let mut tail = Vec::with_capacity(MAX_STDERR_BYTES);
    let mut chunk = [0u8; 4096];
    loop {
        let Ok(bytes_read) = stream.read(&mut chunk) else {
            break;
        };
        if bytes_read == 0 {
            break;
        }
        tail.extend_from_slice(&chunk[..bytes_read]);
        if tail.len() > MAX_STDERR_BYTES {
            let excess = tail.len() - MAX_STDERR_BYTES;
            tail.drain(..excess);
        }
    }
    String::from_utf8_lossy(&tail).to_ascii_lowercase()
}

fn source_index(
    source: &str,
    region: Option<&Region>,
    monitors: &[Rect],
) -> Result<usize, &'static str> {
    let display = region.map(|value| value.display.as_str()).unwrap_or(source);
    monitors
        .iter()
        .position(|monitor| display_id(monitor) == display)
        .ok_or("sourceUnavailable")
}

fn capture_arguments(
    source_index: usize,
    region: Option<&Region>,
    output: VideoOutput,
    quality: Quality,
    path: &Path,
) -> Vec<String> {
    let mut args = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "warning".into(),
        "-f".into(),
        "avfoundation".into(),
        "-capture_cursor".into(),
        "1".into(),
        "-framerate".into(),
        "30".into(),
        "-i".into(),
        format!("{source_index}:none"),
    ];
    if let Some(region) = region {
        args.extend([
            "-vf".into(),
            format!(
                "crop={}:{}:{}:{}",
                region.crop.width, region.crop.height, region.crop.x, region.crop.y
            ),
        ]);
    }
    args.extend(
        output_arguments(output, quality)
            .into_iter()
            .map(str::to_owned),
    );
    args.extend([
        "-an".into(),
        "-n".into(),
        path.to_string_lossy().into_owned(),
    ]);
    args
}

#[cfg(target_os = "macos")]
pub(super) fn preflight(
    window: &WebviewWindow,
    source: &str,
    path: &str,
    audio: AudioOptions,
    options: &RecordingOptions,
    region: Option<&Region>,
    test_encoder: bool,
) -> Vec<serde_json::Value> {
    let mut checks = Vec::new();
    let blocking =
        |id, error: Option<&str>| serde_json::json!({"id": id, "error": error, "blocking": true});
    let runtime =
        crate::native_runtime::dependencies_runtime::get_ffmpeg_path().map_err(|_| "needsFfmpeg");
    checks.push(blocking("runtime", runtime.as_ref().err().copied()));
    if let Ok(ffmpeg) = runtime.as_ref() {
        let avfoundation_available = Command::new(ffmpeg)
            .args(["-hide_banner", "-demuxers"])
            .output()
            .ok()
            .is_some_and(|result| {
                let listing = String::from_utf8_lossy(&result.stdout);
                listing.lines().any(|line| line.contains("avfoundation"))
            });
        checks.push(blocking(
            "captureBackend",
            (!avfoundation_available).then_some("captureFailed"),
        ));
    }

    let monitors = window.available_monitors().map_err(|_| "sourcesFailed");
    let valid_source = monitors.as_ref().ok().and_then(|items| {
        let bounds: Vec<_> = items.iter().map(monitor_bounds).collect();
        source_index(source, region, &bounds).ok()
    });
    checks.push(blocking(
        "source",
        valid_source.is_none().then_some("sourceUnavailable"),
    ));

    let output_path = Path::new(path);
    let valid_output = options.output.valid()
        && options.output.matches_path(output_path)
        && output_path.parent().is_some_and(Path::is_dir)
        && !output_path.exists();
    checks.push(blocking(
        "directory",
        (!valid_output).then_some("invalidPath"),
    ));

    let unsupported = if audio.system_sound || audio.microphone {
        Some("audioUnavailable")
    } else if !options.masks.is_empty()
        || options.camera.is_some()
        || options.application_audio
        || options.separate_tracks
        || options.recoverable
        || options.split_size_mb > 0
        || matches!(options.cursor, super::Cursor::Highlight)
    {
        Some("unsupportedOption")
    } else {
        None
    };
    checks.push(blocking("capabilities", unsupported));

    if test_encoder && valid_output && unsupported.is_none() && runtime.is_ok() {
        let encoder = match options.output.codec {
            Codec::H264 => "libx264",
            Codec::Hevc => "libx265",
            Codec::Av1 => "libaom-av1",
            Codec::Vp9 => "libvpx-vp9",
        };
        let available = Command::new(runtime.as_ref().unwrap())
            .args(["-hide_banner", "-encoders"])
            .output()
            .ok()
            .is_some_and(|result| {
                let listing = String::from_utf8_lossy(&result.stdout);
                listing
                    .lines()
                    .any(|line| line.split_whitespace().any(|word| word == encoder))
            });
        checks.push(blocking(
            "encoder",
            (!available).then_some("videoEncoderUnavailable"),
        ));
    }
    checks
}

#[cfg(target_os = "macos")]
pub(super) fn begin(
    app: &tauri::AppHandle,
    source: String,
    path: String,
    audio: AudioOptions,
    options: RecordingOptions,
    profile_region: Option<Region>,
) -> Result<(), &'static str> {
    options.validate_limits()?;
    if audio.system_sound || audio.microphone {
        return Err("audioUnavailable");
    }
    if !options.masks.is_empty()
        || options.camera.is_some()
        || options.application_audio
        || options.separate_tracks
        || options.recoverable
        || options.split_size_mb > 0
        || matches!(options.cursor, super::Cursor::Highlight)
    {
        return Err("unsupportedOption");
    }
    let monitors = app.available_monitors().map_err(|_| "sourcesFailed")?;
    let monitor_bounds: Vec<_> = monitors.iter().map(monitor_bounds).collect();
    let region = if source == "region" {
        Some(
            profile_region
                .or_else(|| app.state::<RecordingState>().lock().region.clone())
                .ok_or("invalidRegion")?,
        )
    } else {
        None
    };
    let index = source_index(&source, region.as_ref(), &monitor_bounds)?;
    if !options.output.valid() || !options.output.matches_path(Path::new(&path)) {
        return Err("invalidPath");
    }
    let ffmpeg = crate::native_runtime::dependencies_runtime::get_ffmpeg_path()
        .map_err(|_| "needsFfmpeg")?;
    let pid = Arc::new(AtomicI32::new(0));
    let stop = Arc::new(AtomicBool::new(false));
    let timeline = Arc::new(RecordingTimeline::default());
    {
        let recording_state = app.state::<RecordingState>();
        let mut recording = recording_state.lock();
        if recording.stop.is_some() || recording.picking_region || recording.exiting {
            return Err("busy");
        }
        recording.phase = Phase::Starting;
        recording.operation_id = trace::current().or_else(|| trace::operation(None));
        recording.stop = Some(stop.clone());
        recording.timeline = timeline.clone();
        recording.path = None;
        recording.error = None;
        recording.history_write_failed = false;
        recording.markers.clear();
        recording.volume_count = 0;
        recording.capture_pid = Some(pid.clone());
        timeline.lock().start(Instant::now());
    }
    super::update_tray(app);

    let app = app.clone();
    let operation_id = app.state::<RecordingState>().lock().operation_id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        trace::worker(operation_id.clone(), || {
            let path = PathBuf::from(path);
            let mut command = Command::new(&ffmpeg);
            command.args(capture_arguments(
                index,
                region.as_ref(),
                options.output,
                options.quality,
                &path,
            ));
            command
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::piped());
            let mut child = match command.spawn() {
                Ok(child) => child,
                Err(error) => {
                    diagnostics::warn_code("TK-REC-001", "ffmpeg-spawn", "captureFailed", error);
                    finish(&app, None, Some("captureFailed"), None);
                    return;
                }
            };
            pid.store(child.id() as i32, Ordering::Release);
            let mut stderr = child
                .stderr
                .take()
                .map(|mut stream| std::thread::spawn(move || read_stderr_tail(&mut stream)));
            {
                let recording_state = app.state::<RecordingState>();
                let mut recording = recording_state.lock();
                if recording.phase == Phase::Starting {
                    recording.phase = Phase::Recording;
                    trace::stage("recording", "capture", "ok");
                }
            }
            let mut requested_stop = false;
            let status = loop {
                let now = Instant::now();
                let elapsed = timeline.lock().elapsed(now);
                timeline.video_sample(elapsed);
                if options.stop_after_seconds > 0
                    && elapsed >= Duration::from_secs(u64::from(options.stop_after_seconds))
                {
                    stop.store(true, Ordering::Release);
                }
                if stop.load(Ordering::Acquire) && !requested_stop {
                    if pid.load(Ordering::Acquire) > 0 {
                        unsafe {
                            libc::kill(child.id() as i32, libc::SIGCONT);
                        }
                    }
                    use std::io::Write;
                    let quit_sent = child
                        .stdin
                        .as_mut()
                        .is_some_and(|stdin| stdin.write_all(b"q\n").is_ok());
                    if !quit_sent {
                        unsafe {
                            libc::kill(child.id() as i32, libc::SIGINT);
                        }
                    }
                    requested_stop = true;
                }
                match child.try_wait() {
                    Ok(Some(status)) => break Some(status),
                    Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                    Err(error) => {
                        diagnostics::warn_code("TK-REC-001", "ffmpeg-wait", "captureFailed", error);
                        let _ = child.kill();
                        break child.wait().ok();
                    }
                }
            };
            pid.store(0, Ordering::Release);
            let stderr_text = stderr
                .take()
                .and_then(|thread| thread.join().ok())
                .unwrap_or_default();
            let error = if status.is_some_and(|value| value.success()) && path.is_file() {
                None
            } else if permission_failure(&stderr_text) {
                diagnostics::warn_code(
                    "TK-REC-001",
                    "screen-permission",
                    "capturePermissionDenied",
                    "macOS screen recording permission denied",
                );
                Some("capturePermissionDenied")
            } else {
                diagnostics::warn_code(
                    "TK-REC-001",
                    "ffmpeg-exit",
                    "captureFailed",
                    "AVFoundation capture failed",
                );
                Some("captureFailed")
            };
            let saved_path = error.is_none().then(|| path.to_string_lossy().into_owned());
            finish(&app, saved_path, error, Some(timeline));
        });
    });
    Ok(())
}

#[cfg(target_os = "macos")]
fn finish(
    app: &tauri::AppHandle,
    path: Option<String>,
    error: Option<&'static str>,
    timeline: Option<Arc<RecordingTimeline>>,
) {
    let state = app.state::<RecordingState>();
    let (duration, markers) = {
        let mut recording = state.lock();
        if let Some(timeline) = timeline.as_ref() {
            timeline.lock().stop(Instant::now());
        }
        recording.stop = None;
        recording.capture_pid = None;
        recording.error = error;
        let elapsed = recording
            .timeline
            .lock()
            .elapsed(Instant::now())
            .as_millis() as u64;
        if path.is_some() {
            recording.phase = Phase::Saved;
            recording.path = path.clone();
        } else {
            recording.phase = Phase::Failed;
        }
        (elapsed, recording.markers.clone())
    };
    if let Some(path) = path {
        let history_failed = history::record_capture(&path, duration, &markers).is_err();
        state.lock().history_write_failed = history_failed;
    }
    super::update_tray(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_id_is_stable_for_a_display_geometry() {
        assert_eq!(
            display_id(&Rect {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
            }),
            "monitor:-1920:0:1920:1080"
        );
    }

    #[test]
    fn source_index_resolves_geometry_and_region_capture_arguments_crop_locally() {
        let monitors = [
            Rect {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
            },
            Rect {
                x: 0,
                y: 0,
                width: 2560,
                height: 1440,
            },
        ];
        let region = Region {
            display: display_id(&monitors[1]),
            bounds: monitors[1].clone(),
            crop: Rect {
                x: 100,
                y: 200,
                width: 800,
                height: 600,
            },
        };
        assert_eq!(source_index("region", Some(&region), &monitors), Ok(1));

        let args = capture_arguments(
            1,
            Some(&region),
            VideoOutput::default(),
            Quality::Standard,
            Path::new("output.mp4"),
        );
        assert!(args.windows(2).any(|pair| pair == ["-i", "1:none"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-vf", "crop=800:600:100:200"]));
        assert!(args.windows(2).any(|pair| pair == ["-c:v", "libx264"]));
        assert!(args.ends_with(&["-an".into(), "-n".into(), "output.mp4".into()]));
    }

    #[test]
    fn output_arguments_include_container_compatibility_flags() {
        let args = output_arguments(
            VideoOutput {
                container: super::super::format::Container::Mp4,
                codec: Codec::Hevc,
            },
            Quality::Standard,
        );
        assert!(args.windows(2).any(|pair| pair == ["-tag:v", "hvc1"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["-movflags", "+faststart"]));
    }

    #[test]
    fn permission_errors_are_detected_without_matching_generic_failures() {
        assert!(permission_failure("screen recording permission denied"));
        assert!(permission_failure("operation not permitted"));
        assert!(!permission_failure("unknown input device"));
    }

    #[test]
    fn stderr_capture_keeps_only_the_trailing_sixteen_kibibytes() {
        let input = vec![b'x'; 20 * 1024];
        let result = read_stderr_tail(input.as_slice());
        assert_eq!(result.len(), 16 * 1024);
        assert!(result.bytes().all(|byte| byte == b'x'));
    }
}
