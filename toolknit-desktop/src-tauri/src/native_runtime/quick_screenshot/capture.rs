use super::*;

#[cfg(any(windows, test))]
pub(super) fn encode_desktop_bgra(
    width: u32,
    height: u32,
    mut pixels: Vec<u8>,
) -> Result<Vec<u8>, String> {
    use image::{
        codecs::png::{CompressionType, FilterType, PngEncoder},
        ImageEncoder,
    };
    check_pixels(width, height)?;
    let count = width as usize * height as usize;
    if pixels.len() != count * 4 {
        operation::failure("TK-SHOT-001", "pixel-buffer", "invalid-pixel-buffer");
        return Err("screenshot:capture-failed".into());
    }
    // GDI's alpha is undefined. Keep the aligned four-byte pixels so this
    // transform remains vectorizable; RGB compaction was slower in benchmarks.
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
    let mut encoded = Vec::new();
    PngEncoder::new_with_quality(&mut encoded, CompressionType::Fast, FilterType::Adaptive)
        .write_image(&pixels, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|error| {
            diagnostics::warn("TK-SHOT-001", "png-encode", error);
            "screenshot:capture-failed"
        })?;
    Ok(encoded)
}

#[cfg(any(target_os = "macos", test))]
fn monitor_union_bounds(monitors: &[Rect]) -> Result<Rect, String> {
    let left = monitors.iter().map(|monitor| monitor.x).min();
    let top = monitors.iter().map(|monitor| monitor.y).min();
    let right = monitors
        .iter()
        .map(|monitor| i64::from(monitor.x) + i64::from(monitor.width))
        .max();
    let bottom = monitors
        .iter()
        .map(|monitor| i64::from(monitor.y) + i64::from(monitor.height))
        .max();
    let (Some(left), Some(top), Some(right), Some(bottom)) = (left, top, right, bottom) else {
        return Err("screenshot:capture-failed".into());
    };
    let width = u32::try_from(right - i64::from(left)).map_err(|_| "screenshot:capture-failed")?;
    let height = u32::try_from(bottom - i64::from(top)).map_err(|_| "screenshot:capture-failed")?;
    check_pixels(width, height)?;
    Ok(Rect {
        x: left,
        y: top,
        width,
        height,
    })
}

#[cfg(any(target_os = "macos", test))]
fn composite_monitor_images(
    bounds: &Rect,
    monitors: &[Rect],
    captures: &[image::RgbaImage],
) -> Result<Vec<u8>, String> {
    use image::{imageops::overlay, ImageEncoder};

    if monitors.is_empty() || monitors.len() != captures.len() {
        return Err("screenshot:capture-failed".into());
    }
    let mut desktop = image::RgbaImage::new(bounds.width, bounds.height);
    for (monitor, capture) in monitors.iter().zip(captures) {
        if monitor.width != capture.width() || monitor.height != capture.height() {
            return Err("screenshot:capture-failed".into());
        }
        let x = u32::try_from(i64::from(monitor.x) - i64::from(bounds.x))
            .map_err(|_| "screenshot:capture-failed")?;
        let y = u32::try_from(i64::from(monitor.y) - i64::from(bounds.y))
            .map_err(|_| "screenshot:capture-failed")?;
        if x.saturating_add(monitor.width) > bounds.width
            || y.saturating_add(monitor.height) > bounds.height
        {
            return Err("screenshot:capture-failed".into());
        }
        overlay(&mut desktop, capture, i64::from(x), i64::from(y));
    }
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(
            desktop.as_raw(),
            bounds.width,
            bounds.height,
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|_| "screenshot:capture-failed")?;
    Ok(png)
}

#[cfg(windows)]
pub(super) fn capture() -> Result<(Desktop, Vec<u8>), String> {
    use windows::Win32::{
        Foundation::{BOOL, HWND, LPARAM, RECT},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
            Gdi::*,
        },
        UI::WindowsAndMessaging::*,
    };
    struct Surface {
        screen: HDC,
        memory: HDC,
        bitmap: HBITMAP,
        previous: HGDIOBJ,
    }
    impl Drop for Surface {
        fn drop(&mut self) {
            unsafe {
                if self.previous.0 != 0 {
                    SelectObject(self.memory, self.previous);
                }
                if self.bitmap.0 != 0 {
                    let _ = DeleteObject(self.bitmap);
                }
                if self.memory.0 != 0 {
                    let _ = DeleteDC(self.memory);
                }
                if self.screen.0 != 0 {
                    ReleaseDC(HWND::default(), self.screen);
                }
            }
        }
    }
    let bounds = screen_picker_bounds_impl()?;
    check_pixels(bounds.width, bounds.height)?;
    let mut surface = Surface {
        screen: unsafe { GetDC(HWND::default()) },
        memory: HDC::default(),
        bitmap: HBITMAP::default(),
        previous: HGDIOBJ::default(),
    };
    if surface.screen.0 == 0 {
        operation::failure(
            "TK-SHOT-001",
            "desktop-device-context",
            "device-context-unavailable",
        );
        return Err("screenshot:capture-failed".into());
    }
    unsafe {
        surface.memory = CreateCompatibleDC(surface.screen);
        surface.bitmap =
            CreateCompatibleBitmap(surface.screen, bounds.width as i32, bounds.height as i32);
        if surface.memory.0 == 0 || surface.bitmap.0 == 0 {
            let code = if surface.memory.0 == 0 {
                "memory-context-unavailable"
            } else {
                "bitmap-unavailable"
            };
            operation::failure("TK-SHOT-001", "bitmap-allocation", code);
            return Err("screenshot:capture-failed".into());
        }
        surface.previous = SelectObject(surface.memory, surface.bitmap);
        BitBlt(
            surface.memory,
            0,
            0,
            bounds.width as i32,
            bounds.height as i32,
            surface.screen,
            bounds.x,
            bounds.y,
            SRCCOPY | CAPTUREBLT,
        )
        .map_err(|error| {
            diagnostics::warn("TK-SHOT-001", "desktop-bitblt", error);
            "screenshot:capture-failed"
        })?;
    }
    let mut pixels = vec![0u8; bounds.width as usize * bounds.height as usize * 4];
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: bounds.width as i32,
            biHeight: -(bounds.height as i32),
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    // GetDIBits requires the bitmap to be deselected from its drawing DC.
    unsafe {
        SelectObject(surface.memory, surface.previous);
    }
    surface.previous = HGDIOBJ::default();
    if unsafe {
        GetDIBits(
            surface.screen,
            surface.bitmap,
            0,
            bounds.height,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        )
    } != bounds.height as i32
    {
        operation::failure("TK-SHOT-001", "bitmap-read", "incomplete-bitmap-read");
        return Err("screenshot:capture-failed".into());
    }
    drop(surface);
    let output = encode_desktop_bgra(bounds.width, bounds.height, pixels)?;
    unsafe extern "system" fn enumerate(hwnd: HWND, context: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloaked as *mut u32).cast(), 4);
        if cloaked != 0 {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut rect as *mut RECT).cast(),
            std::mem::size_of::<RECT>() as u32,
        )
        .is_err()
            && GetWindowRect(hwnd, &mut rect).is_err()
        {
            return BOOL(1);
        }
        if rect.right > rect.left && rect.bottom > rect.top {
            let list = &mut *(context.0 as *mut Vec<Rect>);
            if list.len() < 1024 {
                list.push(Rect {
                    x: rect.left,
                    y: rect.top,
                    width: (rect.right - rect.left) as u32,
                    height: (rect.bottom - rect.top) as u32,
                });
            }
        }
        BOOL(1)
    }
    let mut windows = Vec::<Rect>::new();
    unsafe {
        EnumWindows(
            Some(enumerate),
            LPARAM((&mut windows as *mut Vec<Rect>) as isize),
        )
        .map_err(|error| {
            diagnostics::warn("TK-SHOT-002", "desktop-window-enumeration", error);
            "screenshot:windows-failed"
        })?;
    }
    Ok((
        Desktop {
            bounds: Rect {
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
            },
            windows,
            monitors: Vec::new(),
        },
        output,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn screenshot_bgra_png_preserves_colors_rows_and_opaque_pixels() {
        let raw = vec![
            1, 2, 3, 0, 11, 12, 13, 40, 21, 22, 23, 255, 31, 32, 33, 0, 41, 42, 43, 127, 51, 52,
            53, 255,
        ];
        let encoded = encode_desktop_bgra(3, 2, raw.clone()).unwrap();
        let image = image::load_from_memory(&encoded).unwrap().to_rgba8();
        let expected: Vec<u8> = raw
            .chunks_exact(4)
            .flat_map(|p| [p[2], p[1], p[0], 255])
            .collect();
        assert_eq!(image.as_raw(), &expected);
        assert_eq!(image.dimensions(), (3, 2));
        assert!(encode_desktop_bgra(3, 2, vec![0; 23]).is_err());
        assert!(encode_desktop_bgra(0, 2, vec![]).is_err());
    }

    #[test]
    fn monitor_capture_composition_preserves_negative_display_origins() {
        let monitors = vec![
            Rect {
                x: -2,
                y: 1,
                width: 2,
                height: 1,
            },
            Rect {
                x: 0,
                y: 1,
                width: 2,
                height: 1,
            },
        ];
        let bounds = monitor_union_bounds(&monitors).unwrap();
        assert_eq!(
            bounds,
            Rect {
                x: -2,
                y: 1,
                width: 4,
                height: 1
            }
        );

        let captures = vec![
            image::RgbaImage::from_pixel(2, 1, image::Rgba([255, 0, 0, 255])),
            image::RgbaImage::from_pixel(2, 1, image::Rgba([0, 0, 255, 255])),
        ];
        let png = composite_monitor_images(&bounds, &monitors, &captures).unwrap();
        let composed = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(composed.dimensions(), (4, 1));
        assert_eq!(composed.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(composed.get_pixel(3, 0).0, [0, 0, 255, 255]);
    }

    #[test]
    fn monitor_capture_composition_rejects_mismatched_or_out_of_bounds_images() {
        let bounds = Rect {
            x: 0,
            y: 0,
            width: 2,
            height: 2,
        };
        let monitor = Rect {
            x: 0,
            y: 0,
            width: 2,
            height: 2,
        };
        let wrong_size = image::RgbaImage::new(1, 2);
        assert!(composite_monitor_images(&bounds, &[monitor.clone()], &[wrong_size]).is_err());

        let outside = Rect {
            x: 1,
            y: 0,
            width: 2,
            height: 2,
        };
        let image = image::RgbaImage::new(2, 2);
        assert!(composite_monitor_images(&bounds, &[outside], &[image]).is_err());
        assert!(monitor_union_bounds(&[]).is_err());
    }
}

#[cfg(target_os = "macos")]
pub(super) fn capture(app: &tauri::AppHandle) -> Result<(Desktop, Vec<u8>), String> {
    use std::{
        fs::{self, OpenOptions},
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };
    use tauri::Manager;

    static NEXT_CAPTURE: AtomicU64 = AtomicU64::new(1);

    struct TemporaryCapture(std::path::PathBuf);
    impl Drop for TemporaryCapture {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    let monitors = app
        .available_monitors()
        .map_err(|_| "screenshot:capture-failed")?;
    if monitors.is_empty() {
        return Err("screenshot:capture-failed".into());
    }

    let monitor_bounds: Vec<_> = monitors
        .iter()
        .map(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            Rect {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
            }
        })
        .collect();
    let bounds = monitor_union_bounds(&monitor_bounds)?;
    let mut captures = Vec::with_capacity(monitors.len());
    for index in 0..monitors.len() {
        let capture_id = NEXT_CAPTURE.fetch_add(1, Ordering::Relaxed);
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "screenshot:capture-failed")?
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "toolknit-screen-capture-{}-{capture_id}-{nonce}.png",
            std::process::id()
        ));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| "screenshot:capture-failed")?;
        drop(file);
        let temporary_capture = TemporaryCapture(path.clone());
        let display = (index + 1).to_string();
        let result = std::process::Command::new("/usr/sbin/screencapture")
            .arg("-x")
            .arg("-D")
            .arg(display)
            .arg("-t")
            .arg("png")
            .arg(&path)
            .output()
            .map_err(|_| "screenshot:capture-failed")?;
        if !result.status.success() || !path.is_file() {
            log::warn!(
                "macOS screencapture failed for display {} with status {:?}",
                index + 1,
                result.status.code()
            );
            return Err("screenshot:capture-failed".into());
        }
        let bytes = fs::read(&path).map_err(|_| "screenshot:capture-failed")?;
        let image = image::load_from_memory(&bytes)
            .map_err(|_| "screenshot:capture-failed")?
            .to_rgba8();
        drop(temporary_capture);

        let monitor_bounds = &monitor_bounds[index];
        if image.width() != monitor_bounds.width || image.height() != monitor_bounds.height {
            log::warn!(
                "macOS display capture size differs from Tauri monitor geometry for display {}",
                index + 1
            );
            return Err("screenshot:capture-failed".into());
        }
        captures.push(image);
    }
    let png = composite_monitor_images(&bounds, &monitor_bounds, &captures)?;
    Ok((
        Desktop {
            bounds,
            windows: Vec::new(),
            monitors: monitor_bounds,
        },
        png,
    ))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn capture() -> Result<(Desktop, Vec<u8>), String> {
    Err("screenshot:windows-only".into())
}
