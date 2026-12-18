mod audio;
pub mod audio_processing;
mod context;
mod credentials;
mod dictation_overlay;
mod text_insertion;
mod transcript_formatting;
mod transcription;
mod usage;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{
    Emitter, Manager, WindowEvent,
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);

use audio::AudioState;
use text_insertion::TextInsertionState;
use transcription::TranscriptionState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    app_name: String,
    app_version: String,
    platform: String,
}

#[tauri::command]
fn get_runtime_info() -> RuntimeInfo {
    RuntimeInfo {
        app_name: "Vox".to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS.to_string(),
    }
}

/// Select one Rustls crypto provider explicitly before any TLS client is created.
///
/// Multiple dependencies can enable both `ring` and `aws-lc-rs` through Cargo
/// feature unification. Rustls then cannot choose a provider automatically.
#[cfg(target_os = "windows")]
fn register_windows_app_id(app: &tauri::AppHandle) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Registry::{
        HKEY_CURRENT_USER, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey,
        RegCreateKeyExW, RegSetValueExW,
    };
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    const APP_ID: &str = "io.github.vaibhav0729.vox";
    let app_id_wide = to_wide(APP_ID);
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(app_id_wide.as_ptr());
    }

    let icon_path = match app.path().app_local_data_dir() {
        Ok(dir) => {
            let _ = std::fs::create_dir_all(&dir);
            let path = dir.join("vox-notification-icon.png");
            let _ = std::fs::write(&path, include_bytes!("../icons/128x128.png"));
            path
        }
        Err(_) => return,
    };

    let subkey = to_wide(&format!("Software\\Classes\\AppUserModelId\\{APP_ID}"));
    let mut hkey = std::ptr::null_mut();
    unsafe {
        let status = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        );
        if status == 0 && !hkey.is_null() {
            let name_key = to_wide("DisplayName");
            let name_val = to_wide("Vox");
            let _ = RegSetValueExW(
                hkey,
                name_key.as_ptr(),
                0,
                REG_SZ,
                name_val.as_ptr().cast(),
                (name_val.len() * 2) as u32,
            );

            let icon_key = to_wide("IconUri");
            let icon_val = to_wide(&icon_path.to_string_lossy());
            let _ = RegSetValueExW(
                hkey,
                icon_key.as_ptr(),
                0,
                REG_SZ,
                icon_val.as_ptr().cast(),
                (icon_val.len() * 2) as u32,
            );
            let _ = RegCloseKey(hkey);
        }
    }
}

#[allow(deprecated)] // ring is explicitly pinned in Cargo.toml
fn install_rustls_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        rustls::crypto::ring::default_provider()
            .install_default()
            .expect("Could not install the Rustls ring crypto provider");
    }
}

fn show_and_focus_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        window
            .set_focus()
            .map_err(|error| format!("Could not focus Vox window: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) -> Result<(), String> {
    show_and_focus_main_window(&app)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before creating Tauri plugins or opening the OpenAI WebSocket.
    install_rustls_crypto_provider();

    let push_to_talk = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);

    let handler_shortcut = push_to_talk;

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = show_and_focus_main_window(app);
        }))
        .manage(AudioState::default())
        .manage(TranscriptionState::default())
        .manage(context::ContextState::default())
        .manage(TextInsertionState::default())
        .manage(usage::UsageState::default())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &handler_shortcut {
                        let state = match event.state() {
                            ShortcutState::Pressed => {
                                // Capture the destination before React receives the
                                // event. Do not overwrite it on the second press
                                // that stops an active transcription.
                                if !app.state::<TranscriptionState>().is_active() {
                                    if let Err(error) =
                                        // The app identity is held in memory for
                                        // context selection. Usage history only
                                        // records it when the user enables app
                                        // breakdown in Usage settings.
                                        app
                                            .state::<TextInsertionState>()
                                            .capture_foreground_target(true)
                                    {
                                        eprintln!(
                                            "Could not capture text insertion target: {error}"
                                        );
                                    }
                                }
                                "pressed"
                            }
                            ShortcutState::Released => "released",
                        };

                        if let Err(error) = app.emit("push-to-talk", state) {
                            eprintln!("Failed to emit push-to-talk event: {error}");
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            focus_main_window,
            audio::start_microphone,
            audio::stop_microphone,
            audio::get_last_capture_summary,
            audio::discard_last_capture,
            audio::export_last_capture_wav,
            credentials::save_openai_api_key,
            credentials::has_openai_api_key,
            credentials::delete_openai_api_key,
            credentials::check_internet_connection,
            context::prepare_dictation_context,
            context::set_dictation_context_mode,
            transcription::start_transcription,
            transcription::commit_transcription,
            transcription::cancel_transcription,
            text_insertion::clear_text_insertion_target,
            text_insertion::copy_transcript_to_clipboard,
            dictation_overlay::show_dictation_overlay,
            dictation_overlay::save_dictation_overlay_position,
            dictation_overlay::set_dictation_overlay_state,
            dictation_overlay::request_dictation_stop,
            dictation_overlay::request_dictation_cancel,
            dictation_overlay::hide_dictation_overlay,
            dictation_overlay::play_dictation_sound,
            usage::get_usage_data,
            usage::set_app_attribution,
            usage::get_captured_app_name,
            usage::get_captured_app_icon,
            usage::record_usage_session,
            usage::clear_usage_data
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if !ALLOW_EXIT.load(Ordering::Acquire) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            #[cfg(target_os = "windows")]
            register_windows_app_id(app.handle());

            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(main_window) = app.get_webview_window("main") {
                    let _ = main_window.hide();
                }
            }

            let tray_menu = MenuBuilder::new(app)
                .text("open", "Open Vox")
                .separator()
                .text("quit", "Quit Vox")
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("vox-tray")
                .menu(&tray_menu)
                .tooltip("Vox — Ctrl+Shift+Space to dictate")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => {
                        let _ = show_and_focus_main_window(app);
                    }
                    "quit" => {
                        ALLOW_EXIT.store(true, Ordering::Release);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let _ = show_and_focus_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            // Build the overlay once at startup. It stays hidden until
            // dictation begins and does not take keyboard focus, while still
            // accepting pointer input for Stop and drag controls.
            let overlay = tauri::WebviewWindowBuilder::new(
                app,
                "dictation-overlay",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Vox Dictation")
            .inner_size(380.0, 215.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .focusable(false)
            .focused(false)
            .visible(false)
            .build()?;

            overlay.set_ignore_cursor_events(false)?;
            app.global_shortcut().register(push_to_talk)?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
