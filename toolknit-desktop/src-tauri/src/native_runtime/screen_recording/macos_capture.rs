use super::{Rect, Source};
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
}
