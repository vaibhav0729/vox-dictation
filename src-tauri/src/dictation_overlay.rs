use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};

const OVERLAY_LABEL: &str = "dictation-overlay";
const OVERLAY_WIDTH_LOGICAL: f64 = 330.0;
const OVERLAY_HEIGHT_LOGICAL: f64 = 190.0;
const OVERLAY_GAP: i32 = 14;

// PlaySoundW interprets the input pointer as an in-memory RIFF/WAVE image.
// Explicit alignment makes the embedded byte arrays safe to pass as that pointer.
#[cfg(target_os = "windows")]
#[repr(align(16))]
struct AlignedWav<const N: usize>([u8; N]);

#[cfg(target_os = "windows")]
static VOX_START_WAV: AlignedWav<{ include_bytes!("../assets/sounds/vox-start.wav").len() }> =
    AlignedWav(*include_bytes!("../assets/sounds/vox-start.wav"));

#[cfg(target_os = "windows")]
static VOX_STOP_WAV: AlignedWav<{ include_bytes!("../assets/sounds/vox-stop.wav").len() }> =
    AlignedWav(*include_bytes!("../assets/sounds/vox-stop.wav"));

/// Shows the non-activating dictation overlay beside the active text caret.
/// If the foreground application does not expose a caret, the mouse position
/// is used as the anchor instead.
#[tauri::command]
pub fn show_dictation_overlay(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or_else(|| "The Vox dictation overlay window was not created.".to_string())?;

    let saved_position = overlay_position_file(&app).ok().and_then(|path| {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|content| serde_json::from_str::<(i32, i32)>(&content).ok())
    });
    let (x, y) = if let Some((saved_x, saved_y)) = saved_position {
        clamp_saved_position(&app, saved_x, saved_y)
    } else {
        let (anchor_x, anchor_y) = active_caret_or_cursor_position();
        clamp_overlay_position(&app, anchor_x, anchor_y)
    };

    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| format!("Could not position the dictation overlay: {error}"))?;
    window
        .show()
        .map_err(|error| format!("Could not show the dictation overlay: {error}"))?;

    // Reset the already-mounted secondary webview every time it is shown.
    let _ = app.emit("dictation-overlay-state", "connecting");
    Ok(())
}

#[tauri::command]
pub fn save_dictation_overlay_position(x: i32, y: i32, app: AppHandle) -> Result<(), String> {
    let path = overlay_position_file(&app)?;
    let parent = path
        .parent()
        .ok_or_else(|| "Could not locate Vox data folder.".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|error| format!("Could not save overlay position: {error}"))?;
    let content = serde_json::to_string(&(x, y))
        .map_err(|error| format!("Could not save overlay position: {error}"))?;
    std::fs::write(path, content)
        .map_err(|error| format!("Could not save overlay position: {error}"))
}

fn overlay_position_file<R: tauri::Runtime>(
    app: &AppHandle<R>,
) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join("dictation-overlay-position.json"))
        .map_err(|error| format!("Could not locate Vox data folder: {error}"))
}

#[tauri::command]
pub fn set_dictation_overlay_state(state: String, app: AppHandle) -> Result<(), String> {
    if !matches!(state.as_str(), "listening" | "transcribing" | "error") {
        return Err("Unknown dictation overlay state.".to_string());
    }

    app.emit("dictation-overlay-state", state)
        .map_err(|error| format!("Could not update the dictation overlay: {error}"))
}

/// Routes the overlay stop action straight to the main window, where the
/// active capture is drained and committed through the normal transcription flow.
#[tauri::command]
pub fn request_dictation_stop(app: AppHandle) -> Result<(), String> {
    app.emit_to("main", "dictation-overlay-stop", ())
        .map_err(|error| format!("Could not stop dictation: {error}"))
}

#[tauri::command]
pub fn request_dictation_cancel(app: AppHandle) -> Result<(), String> {
    app.emit_to("main", "dictation-overlay-cancel", ())
        .map_err(|error| format!("Could not discard dictation: {error}"))
}

#[tauri::command]
pub fn hide_dictation_overlay(app: AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(OVERLAY_LABEL) else {
        return Ok(());
    };

    window
        .hide()
        .map_err(|error| format!("Could not hide the dictation overlay: {error}"))
}

/// Plays Vox's bundled, original dictation cues instead of Windows alert sounds.
/// The frontend preference still controls whether this command is invoked.
#[tauri::command]
pub fn play_dictation_sound(kind: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_MEMORY, SND_NODEFAULT, SND_SYNC};

        // These byte slices have static lifetime, which keeps the in-memory WAV
        // data valid for the entire synchronous PlaySoundW call.
        let sound_data: &'static [u8] = match kind.as_str() {
            "start" => &VOX_START_WAV.0,
            "stop" => &VOX_STOP_WAV.0,
            _ => return Err("Unknown dictation sound type.".to_string()),
        };

        // SND_MEMORY plays the WAV bytes directly; SND_NODEFAULT prevents a
        // Windows alert from being substituted if playback fails.
        // SND_SYNC guarantees the embedded buffer remains valid until playback
        // completes. These cues are ~205 ms, so the call is deliberately brief.
        let succeeded = unsafe {
            PlaySoundW(
                sound_data.as_ptr().cast(),
                std::ptr::null_mut(),
                SND_MEMORY | SND_NODEFAULT | SND_SYNC,
            )
        };
        if succeeded == 0 {
            return Err("Vox could not play its bundled dictation sound.".to_string());
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = kind;
    }

    Ok(())
}

fn clamp_overlay_position<R: tauri::Runtime>(
    app: &AppHandle<R>,
    anchor_x: i32,
    anchor_y: i32,
) -> (i32, i32) {
    // Tauri window sizes are logical pixels; monitor bounds and the placement
    // position are physical pixels. Account for mixed-DPI displays when clamping.
    let monitor = app
        .monitor_from_point(anchor_x as f64, anchor_y as f64)
        .ok()
        .flatten();
    let scale_factor = monitor
        .as_ref()
        .map(|monitor| monitor.scale_factor())
        .filter(|scale| scale.is_finite() && *scale > 0.0)
        .unwrap_or(1.0);
    let overlay_width = (OVERLAY_WIDTH_LOGICAL * scale_factor).round() as i32;
    let overlay_height = (OVERLAY_HEIGHT_LOGICAL * scale_factor).round() as i32;

    // Prefer just above and to the right of the caret so the indicator does
    // not cover the line currently being dictated into.
    let mut x = anchor_x.saturating_add(OVERLAY_GAP);
    let mut y = anchor_y.saturating_sub(overlay_height + OVERLAY_GAP);

    if let Some(monitor) = monitor {
        let position = monitor.position();
        let size = monitor.size();
        let left = position.x;
        let top = position.y;
        let right = left.saturating_add(size.width as i32);
        let bottom = top.saturating_add(size.height as i32);

        if x.saturating_add(overlay_width) > right {
            x = anchor_x.saturating_sub(overlay_width + OVERLAY_GAP);
        }
        if y < top {
            y = anchor_y.saturating_add(OVERLAY_GAP);
        }

        x = x.clamp(left, right.saturating_sub(overlay_width).max(left));
        y = y.clamp(top, bottom.saturating_sub(overlay_height).max(top));
    }

    (x, y)
}

fn clamp_saved_position<R: tauri::Runtime>(app: &AppHandle<R>, x: i32, y: i32) -> (i32, i32) {
    let monitor = app.monitor_from_point(x as f64, y as f64).ok().flatten();
    let Some(monitor) = monitor else {
        return (x, y);
    };
    let scale = monitor.scale_factor();
    let width = (OVERLAY_WIDTH_LOGICAL * scale).round() as i32;
    let height = (OVERLAY_HEIGHT_LOGICAL * scale).round() as i32;
    let position = monitor.position();
    let size = monitor.size();
    let left = position.x;
    let top = position.y;
    let right = left.saturating_add(size.width as i32);
    let bottom = top.saturating_add(size.height as i32);
    (
        x.clamp(left, right.saturating_sub(width).max(left)),
        y.clamp(top, bottom.saturating_sub(height).max(top)),
    )
}

#[cfg(target_os = "windows")]
fn active_caret_or_cursor_position() -> (i32, i32) {
    use std::mem::{size_of, zeroed};

    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::ClientToScreen,
        UI::WindowsAndMessaging::{GUITHREADINFO, GetCursorPos, GetGUIThreadInfo},
    };

    // GetGUIThreadInfo(0, ...) inspects the foreground GUI thread without
    // attaching input queues or activating another window. Some custom editors
    // do not expose a Win32 caret; those fall back to the current mouse cursor.
    // rcCaret is a client-coordinate rectangle, so ClientToScreen converts its
    // bottom edge to a desktop-coordinate anchor for the overlay.
    unsafe {
        let mut info: GUITHREADINFO = zeroed();
        info.cbSize = size_of::<GUITHREADINFO>() as u32;

        if GetGUIThreadInfo(0, &mut info) != 0 && !info.hwndCaret.is_null() {
            let mut point = POINT {
                x: info.rcCaret.left,
                y: info.rcCaret.bottom,
            };

            if ClientToScreen(info.hwndCaret, &mut point) != 0 {
                return (point.x, point.y);
            }
        }

        let mut cursor = POINT { x: 160, y: 120 };
        if GetCursorPos(&mut cursor) != 0 {
            return (cursor.x, cursor.y);
        }

        (160, 120)
    }
}

#[cfg(not(target_os = "windows"))]
fn active_caret_or_cursor_position() -> (i32, i32) {
    (160, 120)
}

//
