mod audio;
pub mod audio_processing;
mod context;
mod credentials;
mod dictation_overlay;
mod text_insertion;
mod transcript_formatting;
mod transcription;
mod usage;

use serde::Serialize;
use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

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
fn install_rustls_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        rustls::crypto::ring::default_provider()
            .install_default()
            .expect("Could not install the Rustls ring crypto provider");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before creating Tauri plugins or opening the OpenAI WebSocket.
    install_rustls_crypto_provider();

    let push_to_talk = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);

    let handler_shortcut = push_to_talk;

    tauri::Builder::default()
        .manage(AudioState::default())
        .manage(TranscriptionState::default())
        .manage(context::ContextState::default())
        .manage(TextInsertionState::default())
        .manage(usage::UsageState::default())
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
            audio::start_microphone,
            audio::stop_microphone,
            audio::get_last_capture_summary,
            audio::discard_last_capture,
            audio::export_last_capture_wav,
            credentials::save_openai_api_key,
            credentials::has_openai_api_key,
            credentials::delete_openai_api_key,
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
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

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
