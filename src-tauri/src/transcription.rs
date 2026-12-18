use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use std::time::Duration;

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot};
use tokio::time::timeout;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{
        Message,
        client::IntoClientRequest,
        http::{HeaderValue, header::AUTHORIZATION},
    },
};

const OPENAI_TRANSCRIPTION_URL: &str = "wss://api.openai.com/v1/realtime?intent=transcription";
const AUDIO_CHANNEL_CAPACITY: usize = 32;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const SESSION_READY_TIMEOUT: Duration = Duration::from_secs(15);

static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);

type RealtimeSocket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

enum TranscriptionCommand {
    Audio(Vec<i16>),
    Commit,
    Cancel,
}

struct SessionHandle {
    id: u64,
    sender: mpsc::Sender<TranscriptionCommand>,
    committed: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct TranscriptionState {
    current: Arc<Mutex<Option<SessionHandle>>>,
}

/// A non-blocking handle used by the native audio-processing worker.
///
/// The audio callback must never call this. The processing worker may call it
/// because it runs on a dedicated thread outside CPAL's real-time callback.
#[allow(dead_code)]
#[derive(Clone)]
pub(crate) struct AudioChunkSender {
    sender: mpsc::Sender<TranscriptionCommand>,
    committed: Arc<AtomicBool>,
}

#[allow(dead_code)]
impl AudioChunkSender {
    pub(crate) fn try_send_pcm16(&self, samples: Vec<i16>) -> Result<(), String> {
        if samples.is_empty() {
            return Ok(());
        }

        if self.committed.load(Ordering::Acquire) {
            return Err("Transcription has already been committed".to_string());
        }

        self.sender
            .try_send(TranscriptionCommand::Audio(samples))
            .map_err(|error| match error {
                mpsc::error::TrySendError::Full(_) => {
                    "Realtime transcription queue is full; audio was not queued".to_string()
                }
                mpsc::error::TrySendError::Closed(_) => {
                    "Realtime transcription connection is no longer available".to_string()
                }
            })
    }
}

impl TranscriptionState {
    pub(crate) fn is_active(&self) -> bool {
        self.current
            .lock()
            .map(|current| current.is_some())
            .unwrap_or(false)
    }

    /// Returns a clone of the current audio sender, if a Realtime session is active.
    #[allow(dead_code)]
    pub(crate) fn audio_sender(&self) -> Result<Option<AudioChunkSender>, String> {
        let current = self
            .current
            .lock()
            .map_err(|_| "Transcription state lock is unavailable".to_string())?;

        Ok(current.as_ref().map(|session| AudioChunkSender {
            sender: session.sender.clone(),
            committed: Arc::clone(&session.committed),
        }))
    }
}

#[tauri::command]
pub async fn start_transcription(
    source: String,
    context_session_id: String,
    default_context_mode: String,
    polish_transcript: bool,
    formatting_effort: Option<String>,
    faithful_mode: bool,
    personal_vocabulary: Vec<String>,
    state: State<'_, TranscriptionState>,
    app: AppHandle,
) -> Result<(), String> {
    // A manual start originates inside Vox, so there is no external target
    // window to type into. Shortcut starts preserve the HWND captured by the
    // native global-shortcut handler before the frontend is notified.
    if source != "shortcut" {
        app.state::<crate::text_insertion::TextInsertionState>()
            .clear_target()?;
    }

    {
        let current = state
            .current
            .lock()
            .map_err(|_| "Transcription state lock is unavailable".to_string())?;

        if current.is_some() {
            return Err("A transcription session is already active".to_string());
        }
    }

    // The API key is loaded only in native Rust code. It is never returned to React.
    let api_key = crate::credentials::load_openai_api_key()?;

    let mut request = OPENAI_TRANSCRIPTION_URL
        .into_client_request()
        .map_err(|error| format!("Could not create OpenAI Realtime request: {error}"))?;

    let authorization = format!("Bearer {api_key}");
    let authorization_header = HeaderValue::from_str(&authorization)
        .map_err(|_| "The saved OpenAI API key could not be used for authentication".to_string())?;

    request
        .headers_mut()
        .insert(AUTHORIZATION, authorization_header);

    let connect_result = timeout(CONNECT_TIMEOUT, connect_async(request))
        .await
        .map_err(|_| "Timed out while connecting to OpenAI Realtime".to_string())?
        .map_err(|error| {
            let text = error.to_string();
            if text.contains("429") || text.to_ascii_lowercase().contains("quota") {
                let msg = "OpenAI API quota reached or rate-limited while connecting. Check your OpenAI billing or replace your key.".to_string();
                let _ = app.emit("openai-quota-exhausted", msg.clone());
                msg
            } else if text.contains("401") || text.contains("403") {
                "OpenAI rejected your API key during connection. Check your key in Settings.".to_string()
            } else {
                format!("Could not connect to OpenAI Realtime: {error}")
            }
        })?;

    let (mut socket, _response) = connect_result;

    let session_update = json!({
        "type": "session.update",
        "session": {
            "type": "transcription",
            "audio": {
                "input": {
                    "format": {
                        "type": "audio/pcm",
                        "rate": 24000
                    },
                    "transcription": {
                        "model": "gpt-live-transcribe"
                    },
                    "turn_detection": null
                }
            }
        }
    });

    socket
        .send(Message::text(session_update.to_string()))
        .await
        .map_err(|error| format!("Could not configure OpenAI transcription: {error}"))?;

    // Do not begin microphone capture until OpenAI confirms the session config.
    let ready_result = timeout(SESSION_READY_TIMEOUT, async {
        loop {
            let incoming = socket
                .next()
                .await
                .ok_or_else(|| {
                    "OpenAI closed the connection before confirming the session".to_string()
                })?
                .map_err(|error| format!("OpenAI Realtime connection failed: {error}"))?;

            match incoming {
                Message::Text(text) => {
                    let event: Value = serde_json::from_str(text.as_str()).map_err(|error| {
                        format!("OpenAI returned invalid session data: {error}")
                    })?;

                    match event.get("type").and_then(Value::as_str) {
                        Some("session.updated") => return Ok(()),
                        Some("error") => {
                            let msg = openai_error_message(&event);
                            if is_quota_error(&event) {
                                let _ = app.emit("openai-quota-exhausted", msg.clone());
                            }
                            return Err(msg);
                        }
                        _ => {}
                    }
                }
                Message::Close(_) => {
                    return Err(
                        "OpenAI closed the connection before confirming the session".to_string()
                    );
                }
                _ => {}
            }
        }
    })
    .await
    .map_err(|_| "Timed out waiting for OpenAI to configure transcription".to_string())?;

    ready_result?;

    let (sender, receiver) = mpsc::channel(AUDIO_CHANNEL_CAPACITY);
    let context_mode = app
        .state::<crate::context::ContextState>()
        .take_pending(&context_session_id)
        .ok()
        .flatten();
    let default_context_mode = crate::context::parse_mode(&default_context_mode);
    let personal_vocabulary = if polish_transcript {
        sanitize_personal_vocabulary(personal_vocabulary)
    } else {
        Vec::new()
    };
    let session_id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
    let committed = Arc::new(AtomicBool::new(false));
    let current = Arc::clone(&state.current);

    {
        let mut active = current
            .lock()
            .map_err(|_| "Transcription state lock is unavailable".to_string())?;

        // Protect against two concurrent start commands racing during connection setup.
        if active.is_some() {
            return Err("A transcription session was started concurrently".to_string());
        }

        *active = Some(SessionHandle {
            id: session_id,
            sender,
            committed,
        });
    }

    let event_app = app.clone();
    tauri::async_runtime::spawn(async move {
        run_realtime_session(
            socket,
            receiver,
            event_app,
            current,
            session_id,
            polish_transcript,
            formatting_effort.as_deref().unwrap_or("low").to_string(),
            faithful_mode,
            personal_vocabulary,
            context_mode,
            default_context_mode,
            context_session_id,
        )
        .await;
    });

    let _ = app.emit("transcription-status", "connected");
    Ok(())
}

fn sanitize_personal_vocabulary(terms: Vec<String>) -> Vec<String> {
    let mut sanitized = Vec::with_capacity(terms.len().min(100));
    for term in terms {
        let term = term.trim();
        if term.is_empty() || term.chars().count() > 80 || term.chars().any(char::is_control) {
            continue;
        }
        if sanitized
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(term))
        {
            continue;
        }
        sanitized.push(term.to_string());
        if sanitized.len() == 100 {
            break;
        }
    }
    sanitized
}

#[tauri::command]
pub async fn commit_transcription(state: State<'_, TranscriptionState>) -> Result<(), String> {
    let (sender, committed) = {
        let current = state
            .current
            .lock()
            .map_err(|_| "Transcription state lock is unavailable".to_string())?;

        let session = current
            .as_ref()
            .ok_or_else(|| "There is no active transcription session".to_string())?;

        (session.sender.clone(), Arc::clone(&session.committed))
    };

    if committed.swap(true, Ordering::AcqRel) {
        return Err("This transcription session has already been committed".to_string());
    }

    sender
        .send(TranscriptionCommand::Commit)
        .await
        .map_err(|_| "Could not commit audio because the Realtime connection closed".to_string())
}

#[tauri::command]
pub async fn cancel_transcription(state: State<'_, TranscriptionState>) -> Result<(), String> {
    let (sender, committed) = {
        let current = state
            .current
            .lock()
            .map_err(|_| "Transcription state lock is unavailable".to_string())?;

        let session = current
            .as_ref()
            .ok_or_else(|| "There is no active transcription session".to_string())?;

        (session.sender.clone(), Arc::clone(&session.committed))
    };

    if committed.swap(true, Ordering::AcqRel) {
        return Err("This transcription session is already ending".to_string());
    }

    sender
        .send(TranscriptionCommand::Cancel)
        .await
        .map_err(|_| "Could not cancel because the Realtime connection closed".to_string())
}

async fn run_realtime_session(
    socket: RealtimeSocket,
    mut receiver: mpsc::Receiver<TranscriptionCommand>,
    app: AppHandle,
    current: Arc<Mutex<Option<SessionHandle>>>,
    session_id: u64,
    polish_transcript: bool,
    formatting_effort: String,
    faithful_mode: bool,
    personal_vocabulary: Vec<String>,
    mut context_mode: Option<oneshot::Receiver<crate::context::ContextMode>>,
    default_context_mode: crate::context::ContextMode,
    context_session_id: String,
) {
    let (mut write, mut read) = socket.split();
    let mut committed = false;
    let mut terminal_status = "disconnected";

    'session: loop {
        tokio::select! {
            command = receiver.recv(), if !committed => {
                match command {
                    Some(TranscriptionCommand::Audio(samples)) => {
                        let audio = encode_pcm16_base64(&samples);
                        let event = json!({
                            "type": "input_audio_buffer.append",
                            "audio": audio
                        });

                        if let Err(error) = write.send(Message::text(event.to_string())).await {
                            let _ = app.emit(
                                "transcription-error",
                                format!("Could not send audio to OpenAI Realtime: {error}"),
                            );
                            terminal_status = "error";
                            break 'session;
                        }
                    }
                    Some(TranscriptionCommand::Commit) => {
                        let event = json!({ "type": "input_audio_buffer.commit" });

                        if let Err(error) = write.send(Message::text(event.to_string())).await {
                            let _ = app.emit(
                                "transcription-error",
                                format!("Could not commit audio with OpenAI Realtime: {error}"),
                            );
                            terminal_status = "error";
                            break 'session;
                        }

                        committed = true;
                        let _ = app.emit("transcription-status", "finalizing");
                    }
                    Some(TranscriptionCommand::Cancel) => {
                        terminal_status = "cancelled";
                        break 'session;
                    }
                    None => {
                        break 'session;
                    }
                }
            }
            incoming = read.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        let event: Value = match serde_json::from_str(text.as_str()) {
                            Ok(event) => event,
                            Err(error) => {
                                let _ = app.emit(
                                    "transcription-error",
                                    format!("OpenAI returned an invalid event: {error}"),
                                );
                                terminal_status = "error";
                                break 'session;
                            }
                        };

                        match event.get("type").and_then(Value::as_str) {
                            Some("conversation.item.input_audio_transcription.delta") => {
                                let _ = app.emit(
                                    "transcription-delta",
                                    json!({
                                        "itemId": event.get("item_id").and_then(Value::as_str),
                                        "delta": event.get("delta").and_then(Value::as_str).unwrap_or_default()
                                    }),
                                );
                            }
                            Some("conversation.item.input_audio_transcription.completed") => {
                                let raw_transcript = event
                                    .get("transcript")
                                    .and_then(Value::as_str)
                                    .unwrap_or_default()
                                    .to_string();

                                let transcript = if polish_transcript {
                                    let _ = app.emit("transcription-status", "formatting");
                                    let selected_mode = match app
                                        .state::<crate::context::ContextState>()
                                        .current_override(&context_session_id)
                                    {
                                        Some(mode) => mode,
                                        None => {
                                            let detected = match context_mode.take() {
                                                Some(receiver) => timeout(Duration::from_secs(4), receiver)
                                                    .await
                                                    .ok()
                                                    .and_then(Result::ok)
                                                    .unwrap_or(default_context_mode),
                                                None => default_context_mode,
                                            };
                                            app.state::<crate::context::ContextState>()
                                                .current_override(&context_session_id)
                                                .unwrap_or(detected)
                                        }
                                    };
                                    let api_key = crate::credentials::load_openai_api_key();
                                    match api_key {
                                        Ok(api_key) => {
                                            let result = crate::transcript_formatting::format_transcript(
                                                &api_key,
                                                &raw_transcript,
                                                &personal_vocabulary,
                                                faithful_mode,
                                                selected_mode,
                                                &formatting_effort,
                                            )
                                            .await;
                                            if let Some(error) = result.error {
                                                if result.quota_exhausted {
                                                    let _ = app.emit("openai-quota-exhausted", error.clone());
                                                }
                                                let _ = app.emit("transcription-error", error);
                                            }
                                            result.text
                                        }
                                        Err(_) => raw_transcript.clone(),
                                    }
                                } else {
                                    raw_transcript.clone()
                                };

                                // The final transcript is inserted natively before
                                // the session returns to its completed state.
                                let _ = app.emit("transcription-status", "inserting");
                                let _ = app.emit(
                                    "transcription-completed",
                                    json!({
                                        "itemId": event.get("item_id").and_then(Value::as_str),
                                        "transcript": transcript,
                                        "rawTranscript": raw_transcript
                                    }),
                                );
                                crate::text_insertion::insert_final_transcript(&app, &transcript).await;
                                terminal_status = "completed";
                                break 'session;
                            }
                            Some("conversation.item.input_audio_transcription.failed") => {
                                // Transcription failures use their own server
                                // event; they do not arrive as a generic
                                // Realtime `error` event. Surface the provider
                                // reason and terminate this session so the UI
                                // cannot remain stuck in "Finishing up".
                                let msg = openai_error_message(&event);
                                if is_quota_error(&event) {
                                    let _ = app.emit("openai-quota-exhausted", msg.clone());
                                }
                                let _ = app.emit("transcription-error", msg);
                                terminal_status = "error";
                                break 'session;
                            }
                            Some("error") => {
                                let msg = openai_error_message(&event);
                                if is_quota_error(&event) {
                                    let _ = app.emit("openai-quota-exhausted", msg.clone());
                                }
                                let _ = app.emit("transcription-error", msg);
                                terminal_status = "error";
                                break 'session;
                            }
                            _ => {}
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if write.send(Message::Pong(payload)).await.is_err() {
                            terminal_status = "disconnected";
                            break 'session;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        break 'session;
                    }
                    Some(Err(error)) => {
                        let _ = app.emit(
                            "transcription-error",
                            format!("OpenAI Realtime connection failed: {error}"),
                        );
                        terminal_status = "error";
                        break 'session;
                    }
                    Some(Ok(_)) => {}
                }
            }
        }
    }

    let _ = write.close().await;

    if terminal_status != "completed" {
        let _ = app
            .state::<crate::text_insertion::TextInsertionState>()
            .clear_target();
    }

    if let Ok(mut active) = current.lock() {
        if active
            .as_ref()
            .is_some_and(|session| session.id == session_id)
        {
            *active = None;
        }
    }

    let _ = app.emit("transcription-status", terminal_status);
}

fn encode_pcm16_base64(samples: &[i16]) -> String {
    let mut bytes = Vec::with_capacity(samples.len().saturating_mul(2));

    for sample in samples {
        bytes.extend_from_slice(&sample.to_le_bytes());
    }

    BASE64.encode(bytes)
}

fn is_quota_error(event: &Value) -> bool {
    let error = event.get("error");
    let code = error
        .and_then(|e| e.get("code"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let err_type = error
        .and_then(|e| e.get("type"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let message = error
        .and_then(|e| e.get("message"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    code == "insufficient_quota"
        || err_type == "insufficient_quota"
        || message.contains("exceeded your current quota")
        || message.contains("billing")
}

fn openai_error_message(event: &Value) -> String {
    event
        .get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| "OpenAI Realtime returned an unspecified error".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm16_audio_is_encoded_as_little_endian_bytes() {
        let encoded = encode_pcm16_base64(&[0x1234, -2]);
        let decoded = BASE64.decode(encoded).unwrap();

        assert_eq!(decoded, vec![0x34, 0x12, 0xfe, 0xff]);
    }

    #[test]
    fn empty_audio_encodes_to_empty_base64() {
        assert_eq!(encode_pcm16_base64(&[]), "");
    }

    #[test]
    fn openai_error_message_uses_server_message() {
        let event = json!({
            "type": "error",
            "error": { "message": "Invalid API key" }
        });

        assert_eq!(openai_error_message(&event), "Invalid API key");
    }

    #[test]
    fn openai_error_message_has_safe_fallback() {
        let event = json!({ "type": "error" });

        assert_eq!(
            openai_error_message(&event),
            "OpenAI Realtime returned an unspecified error"
        );
    }
}
