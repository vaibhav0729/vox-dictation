use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

const MAX_TRANSCRIPT_CHARACTERS: usize = 100_000;

// Serialize Vox-owned clipboard operations so an explicit Copy transcript
// action cannot race an automatic paste/restore transaction.
static CLIPBOARD_OPERATION_LOCK: Mutex<()> = Mutex::new(());

#[derive(Default)]
pub struct TextInsertionState {
    target_window: Mutex<Option<isize>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextInsertionResult {
    pub status: String,
    pub message: String,
}

#[derive(Debug)]
enum PasteFailure {
    ClipboardUntouched(String),
    ClipboardChangedBeforePaste(String),
    TranscriptLeftOnClipboard(String),
    ClipboardStateUncertain(String),
}

#[derive(Debug)]
enum PasteOutcome {
    Restored,
    ClipboardChanged,
    TranscriptLeftOnClipboard(String),
    RestoreFailed(String),
}

impl TextInsertionState {
    /// Captures the current foreground application, excluding Vox itself.
    /// Called by the native global-shortcut handler before the UI is notified.
    pub(crate) fn capture_foreground_target(&self) -> Result<(), String> {
        #[cfg(target_os = "windows")]
        {
            let target = windows::foreground_external_window();
            let mut current = self
                .target_window
                .lock()
                .map_err(|_| "Text insertion state lock is unavailable".to_string())?;
            *current = target;
            Ok(())
        }

        #[cfg(not(target_os = "windows"))]
        {
            let mut current = self
                .target_window
                .lock()
                .map_err(|_| "Text insertion state lock is unavailable".to_string())?;
            *current = None;
            Err("Native text insertion is currently supported on Windows only".to_string())
        }
    }

    pub(crate) fn clear_target(&self) -> Result<(), String> {
        let mut current = self
            .target_window
            .lock()
            .map_err(|_| "Text insertion state lock is unavailable".to_string())?;
        *current = None;
        Ok(())
    }

    fn take_target(&self) -> Result<Option<isize>, String> {
        let mut current = self
            .target_window
            .lock()
            .map_err(|_| "Text insertion state lock is unavailable".to_string())?;
        Ok(current.take())
    }
}

/// Attempts automatic insertion after the final transcription event.
/// The blocking Win32 clipboard transaction runs on Tokio's blocking pool so
/// its compatibility delay never blocks a Realtime WebSocket worker.
pub(crate) async fn insert_final_transcript(
    app: &AppHandle,
    transcript: &str,
) -> TextInsertionResult {
    let target = match app.state::<TextInsertionState>().take_target() {
        Ok(target) => target,
        Err(error) => {
            let result = TextInsertionResult {
                status: "error".to_string(),
                message: format!(
                    "{error} Transcript remains available in Vox; the clipboard was not changed."
                ),
            };
            let _ = app.emit("text-insertion-result", &result);
            return result;
        }
    };

    if transcript.trim().is_empty() {
        let result = TextInsertionResult {
            status: "error".to_string(),
            message: "OpenAI returned an empty transcript; nothing was inserted.".to_string(),
        };
        let _ = app.emit("text-insertion-result", &result);
        return result;
    }

    if transcript.chars().count() > MAX_TRANSCRIPT_CHARACTERS {
        let result = TextInsertionResult {
            status: "error".to_string(),
            message: "The transcript exceeds the automatic insertion limit. It remains available in Vox; use Copy transcript.".to_string(),
        };
        let _ = app.emit("text-insertion-result", &result);
        return result;
    }

    let app_for_worker = app.clone();
    let transcript_for_worker = transcript.to_string();

    let result = match tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            match target {
                Some(hwnd) => windows::paste_with_clipboard_transaction(
                    &app_for_worker,
                    hwnd,
                    &transcript_for_worker,
                ),
                None => Err(PasteFailure::ClipboardUntouched(
                    "No external target application was captured. Start dictation with Ctrl + Shift + Space from the application where you want the text. The clipboard was not changed.".to_string(),
                )),
            }
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app_for_worker, target, transcript_for_worker);
            Err(PasteFailure::ClipboardUntouched(
                "Native text insertion is currently supported on Windows only.".to_string(),
            ))
        }
    })
    .await
    {
        Ok(Ok(PasteOutcome::Restored)) => TextInsertionResult {
            status: "inserted".to_string(),
            message: "Paste shortcut sent and the previous clipboard contents were restored. Verify the text in the target field.".to_string(),
        },
        Ok(Ok(PasteOutcome::ClipboardChanged)) => TextInsertionResult {
            status: "inserted".to_string(),
            message: "Paste shortcut sent. A newer clipboard change was detected, so Vox left it untouched. Verify that the transcript appeared in the target field.".to_string(),
        },
        Ok(Ok(PasteOutcome::TranscriptLeftOnClipboard(reason))) => TextInsertionResult {
            status: "copied".to_string(),
            message: format!("{reason} The transcript remains on the clipboard for manual pasting; the previous clipboard was not restored."),
        },
        Ok(Ok(PasteOutcome::RestoreFailed(reason))) => TextInsertionResult {
            status: "error".to_string(),
            message: format!("Vox sent the paste shortcut but could not complete clipboard restoration: {reason}. Check the destination and clipboard before retrying."),
        },
        Ok(Err(PasteFailure::ClipboardUntouched(reason))) => TextInsertionResult {
            status: "error".to_string(),
            message: format!("{reason} Your original clipboard was left untouched. Use Copy transcript if you need to paste manually."),
        },
        Ok(Err(PasteFailure::ClipboardChangedBeforePaste(reason))) => TextInsertionResult {
            status: "error".to_string(),
            message: format!("{reason} Vox did not send the paste shortcut or restore an older clipboard snapshot. The transcript remains available in Vox."),
        },
        Ok(Err(PasteFailure::TranscriptLeftOnClipboard(reason))) => TextInsertionResult {
            status: "copied".to_string(),
            message: format!("{reason} The transcript remains on the clipboard for manual pasting; the previous clipboard was not restored."),
        },
        Ok(Err(PasteFailure::ClipboardStateUncertain(reason))) => TextInsertionResult {
            status: "error".to_string(),
            message: format!("{reason} Check the destination and clipboard before retrying. The transcript remains available in Vox."),
        },
        Err(error) => TextInsertionResult {
            status: "error".to_string(),
            message: format!("Text insertion worker failed: {error}. The transcript remains available in Vox."),
        },
    };

    let _ = app.emit("text-insertion-result", &result);
    result
}

/// Explicit user action. Unlike automatic insertion, this command intentionally
/// replaces the clipboard because the user pressed Copy transcript.
#[tauri::command]
pub async fn copy_transcript_to_clipboard(transcript: String) -> Result<(), String> {
    if transcript.trim().is_empty() {
        return Err("There is no transcript to copy.".to_string());
    }

    if transcript.chars().count() > MAX_TRANSCRIPT_CHARACTERS {
        return Err("The transcript exceeds the copy limit.".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let _clipboard_lock = CLIPBOARD_OPERATION_LOCK
            .lock()
            .map_err(|_| "Clipboard operation lock is unavailable.".to_string())?;
        let mut clipboard = arboard::Clipboard::new()
            .map_err(|error| format!("Could not open the system clipboard: {error}"))?;
        clipboard
            .set_text(transcript)
            .map_err(|error| format!("Could not copy the transcript: {error}"))
    })
    .await
    .map_err(|error| format!("Clipboard worker failed: {error}"))?
}

#[tauri::command]
pub fn clear_text_insertion_target(state: State<'_, TextInsertionState>) -> Result<(), String> {
    state.clear_target()
}

#[cfg(target_os = "windows")]
mod windows {
    use std::{
        mem::size_of,
        thread,
        time::{Duration, Instant},
    };

    use super::{CLIPBOARD_OPERATION_LOCK, PasteFailure, PasteOutcome};
    use tauri::{AppHandle, Manager};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND},
        System::{
            DataExchange::{
                CloseClipboard, CountClipboardFormats, EmptyClipboard, EnumClipboardFormats,
                GetClipboardData, GetClipboardSequenceNumber, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock},
            Threading::{
                GetCurrentProcessId, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
                QueryFullProcessImageNameW,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput, VK_CONTROL,
                VK_V,
            },
            WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, IsWindow},
        },
    };

    const CF_UNICODETEXT: u32 = 13;
    const MAX_CLIPBOARD_FORMATS: usize = 128;
    const MAX_CLIPBOARD_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;
    const MAX_SINGLE_FORMAT_BYTES: usize = 32 * 1024 * 1024;
    const OPEN_CLIPBOARD_ATTEMPTS: usize = 10;
    const OPEN_CLIPBOARD_RETRY_DELAY: Duration = Duration::from_millis(10);

    // GDI/object-backed formats cannot safely be duplicated by copying an
    // HGLOBAL byte buffer. Abort before EmptyClipboard if any are present.
    const CF_BITMAP: u32 = 2;
    const CF_METAFILEPICT: u32 = 3;
    const CF_PALETTE: u32 = 9;
    const CF_ENHMETAFILE: u32 = 14;
    const CF_OWNERDISPLAY: u32 = 0x0080;
    const CF_DSPBITMAP: u32 = 0x0082;
    const CF_DSPMETAFILEPICT: u32 = 0x0083;
    const CF_DSPENHMETAFILE: u32 = 0x008E;

    const REMOTE_APP_RESTORE_DELAY: Duration = Duration::from_secs(5);
    const OFFICE_APP_RESTORE_DELAY: Duration = Duration::from_secs(3);
    const DEFAULT_RESTORE_DELAY: Duration = Duration::from_millis(500);

    struct ClipboardFormatSnapshot {
        format: u32,
        bytes: Vec<u8>,
    }

    struct OwnedGlobalBlock {
        format: u32,
        handle: HGLOBAL,
        transferred_to_clipboard: bool,
    }

    impl Drop for OwnedGlobalBlock {
        fn drop(&mut self) {
            if !self.transferred_to_clipboard && !self.handle.is_null() {
                // SAFETY: this block was allocated by GlobalAlloc and ownership
                // was not transferred to the system clipboard.
                unsafe {
                    let _ = GlobalFree(self.handle);
                }
            }
        }
    }

    impl OwnedGlobalBlock {
        fn from_bytes(format: u32, bytes: &[u8]) -> Result<Self, String> {
            if bytes.is_empty() {
                return Err(format!("Clipboard format {format} has an empty payload."));
            }

            // SAFETY: GlobalAlloc creates a movable global-memory block for the
            // byte payload that SetClipboardData expects.
            let handle = unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes.len()) };
            if handle.is_null() {
                return Err(format!(
                    "Could not allocate memory for clipboard format {format}."
                ));
            }

            // SAFETY: the handle was just allocated by GlobalAlloc and is not
            // currently locked by another caller.
            let destination = unsafe { GlobalLock(handle) } as *mut u8;
            if destination.is_null() {
                // SAFETY: ownership has not been transferred to the clipboard.
                unsafe {
                    let _ = GlobalFree(handle);
                }
                return Err(format!(
                    "Could not lock memory for clipboard format {format}."
                ));
            }

            // SAFETY: destination has at least bytes.len() writable bytes.
            unsafe {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), destination, bytes.len());
                let _ = GlobalUnlock(handle);
            }

            Ok(Self {
                format,
                handle,
                transferred_to_clipboard: false,
            })
        }

        fn transfer_to_clipboard(&mut self) -> Result<(), String> {
            // SAFETY: the clipboard is open; handle is a movable HGLOBAL owned
            // by this block and has not previously been transferred.
            let result = unsafe { SetClipboardData(self.format, self.handle as HANDLE) };
            if result.is_null() {
                return Err(format!(
                    "Windows rejected clipboard format {}.",
                    self.format
                ));
            }

            // SetClipboardData transfers ownership to Windows on success.
            self.transferred_to_clipboard = true;
            Ok(())
        }
    }

    struct ClipboardGuard;

    impl ClipboardGuard {
        fn open(owner: HWND) -> Result<Self, String> {
            for attempt in 0..OPEN_CLIPBOARD_ATTEMPTS {
                // SAFETY: owner is Vox's live Tauri window HWND.
                if unsafe { OpenClipboard(owner) } != 0 {
                    return Ok(Self);
                }

                if attempt + 1 < OPEN_CLIPBOARD_ATTEMPTS {
                    thread::sleep(OPEN_CLIPBOARD_RETRY_DELAY);
                }
            }

            Err("The Windows clipboard is busy. Vox left it unchanged.".to_string())
        }
    }

    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            // SAFETY: this guard is created only after a successful OpenClipboard.
            unsafe {
                CloseClipboard();
            }
        }
    }

    struct ClipboardTransaction {
        owner: HWND,
        sequence_after_publish: u32,
        restore_allowed: bool,
        restore_blocks: Vec<OwnedGlobalBlock>,
    }

    pub(super) fn foreground_external_window() -> Option<isize> {
        // SAFETY: these calls only query the current foreground window/process.
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }

            let mut process_id = 0_u32;
            GetWindowThreadProcessId(hwnd, &mut process_id);
            if process_id == 0 || process_id == GetCurrentProcessId() {
                return None;
            }

            Some(hwnd as isize)
        }
    }

    pub(super) fn paste_with_clipboard_transaction(
        app: &AppHandle,
        target_handle: isize,
        transcript: &str,
    ) -> Result<PasteOutcome, PasteFailure> {
        let _transaction_guard = CLIPBOARD_OPERATION_LOCK.lock().map_err(|_| {
            PasteFailure::ClipboardUntouched(
                "Clipboard transaction lock is unavailable.".to_string(),
            )
        })?;

        let target = target_handle as HWND;
        ensure_target_is_foreground(target).map_err(PasteFailure::ClipboardUntouched)?;

        let owner = vox_window_handle(app).map_err(PasteFailure::ClipboardUntouched)?;
        let mut transaction = begin_clipboard_transaction(owner, transcript)?;

        let process_name = target_process_name(target)
            .unwrap_or_default()
            .to_ascii_lowercase();
        let inputs = build_paste_inputs(&process_name);
        let expected = inputs.len() as u32;

        // Re-read the actual CF_UNICODETEXT payload immediately before paste.
        // Clipboard managers and Windows history services can legitimately
        // touch clipboard formats after publication; a sequence-number change
        // alone is not proof that the text was replaced. We therefore verify
        // the exact transcript, and only abort when the current text differs or
        // the clipboard keeps changing during the verification window.
        let published_sequence = transaction.sequence_after_publish;
        let verified_sequence = verify_transcript_before_paste(owner, transcript)?;
        if verified_sequence != published_sequence {
            // The clipboard changed after Vox published the transcript but it
            // still contains the exact same text. Pasting that text is safe;
            // restoring the older snapshot is not, because the change may have
            // come from a newer user/manager clipboard operation.
            transaction.restore_allowed = false;
        }
        transaction.sequence_after_publish = verified_sequence;

        ensure_target_is_foreground(target).map_err(PasteFailure::TranscriptLeftOnClipboard)?;

        // Last-moment check. If a clipboard manager touched the sequence, verify
        // the text again rather than treating every sequence change as failure.
        let pre_send_sequence = unsafe { GetClipboardSequenceNumber() };
        if pre_send_sequence != transaction.sequence_after_publish {
            let reverified_sequence = verify_transcript_before_paste(owner, transcript)?;
            transaction.restore_allowed = false;
            transaction.sequence_after_publish = reverified_sequence;
        }

        // There is no Win32 atomic API that combines a clipboard compare with a
        // paste keystroke. This final check narrows that unavoidable race to the
        // interval between this read and SendInput.
        if unsafe { GetClipboardSequenceNumber() } != transaction.sequence_after_publish {
            return Err(PasteFailure::ClipboardChangedBeforePaste(
                "The clipboard kept changing immediately before insertion. Vox did not send the paste shortcut or restore an older clipboard snapshot. The transcript remains available in Vox.".to_string(),
            ));
        }

        // SAFETY: inputs is a valid contiguous INPUT array for the duration of
        // the call. The original target was checked immediately before injection.
        let inserted = unsafe { SendInput(expected, inputs.as_ptr(), size_of::<INPUT>() as i32) };

        if inserted != expected {
            release_paste_keys(&process_name);
            return Err(PasteFailure::TranscriptLeftOnClipboard(format!(
                "Windows accepted {inserted} of {expected} paste shortcut events."
            )));
        }

        // Wispr Flow documents longer clipboard holds for Office and remote
        // desktop apps. The delay is application-specific; never restore while
        // the user has changed the clipboard in the meantime.
        let restore_delay = restore_delay_for_process(&process_name);
        let deadline = Instant::now() + restore_delay;
        while Instant::now() < deadline {
            if unsafe { GetClipboardSequenceNumber() } != transaction.sequence_after_publish {
                return Ok(PasteOutcome::ClipboardChanged);
            }
            thread::sleep(
                Duration::from_millis(25).min(deadline.saturating_duration_since(Instant::now())),
            );
        }

        if let Err(reason) = ensure_target_is_foreground(target) {
            return Ok(PasteOutcome::TranscriptLeftOnClipboard(reason));
        }

        match transaction.restore_if_unchanged() {
            Ok(true) => Ok(PasteOutcome::Restored),
            Ok(false) => Ok(PasteOutcome::ClipboardChanged),
            Err(reason) => Ok(PasteOutcome::RestoreFailed(reason)),
        }
    }

    fn vox_window_handle(app: &AppHandle) -> Result<HWND, String> {
        let window = app.get_webview_window("main").ok_or_else(|| {
            "Could not find Vox's main window to own the clipboard transaction.".to_string()
        })?;
        let hwnd = window
            .hwnd()
            .map_err(|error| format!("Could not get Vox's native window handle: {error}"))?;
        let handle = hwnd.0 as HWND;
        if handle.is_null() {
            return Err("Vox's native window handle is invalid.".to_string());
        }
        Ok(handle)
    }

    fn ensure_target_is_foreground(target: HWND) -> Result<(), String> {
        // SAFETY: IsWindow and GetForegroundWindow only inspect window handles.
        unsafe {
            if target.is_null() || IsWindow(target) == 0 {
                return Err("The original target window no longer exists.".to_string());
            }

            if GetForegroundWindow() != target {
                return Err(
                    "The original target application is no longer foreground. Vox refused to paste into a different window.".to_string(),
                );
            }
        }

        Ok(())
    }

    fn begin_clipboard_transaction(
        owner: HWND,
        transcript: &str,
    ) -> Result<ClipboardTransaction, PasteFailure> {
        let clipboard_guard =
            ClipboardGuard::open(owner).map_err(PasteFailure::ClipboardUntouched)?;
        let snapshot = snapshot_open_clipboard().map_err(PasteFailure::ClipboardUntouched)?;

        // Allocate all restoration memory before EmptyClipboard. If allocation
        // fails, the existing clipboard has not been modified.
        let mut restore_blocks = Vec::with_capacity(snapshot.len());
        for entry in &snapshot {
            restore_blocks.push(
                OwnedGlobalBlock::from_bytes(entry.format, &entry.bytes)
                    .map_err(PasteFailure::ClipboardUntouched)?,
            );
        }

        let mut transcript_blocks = build_transcript_clipboard_blocks(transcript)
            .map_err(PasteFailure::ClipboardUntouched)?;

        // EmptyClipboard assigns ownership to the HWND passed to OpenClipboard.
        // It is essential that this is Vox's own HWND, not NULL or the target's.
        if unsafe { EmptyClipboard() } == 0 {
            return Err(PasteFailure::ClipboardUntouched(
                "Windows could not replace the clipboard. Existing contents were left in place."
                    .to_string(),
            ));
        }

        for block in &mut transcript_blocks {
            if let Err(error) = block.transfer_to_clipboard() {
                let restore_result = restore_blocks_while_open(&mut restore_blocks);
                return match restore_result {
                    Ok(()) => Err(PasteFailure::ClipboardUntouched(format!(
                        "{error} Vox restored the original clipboard."
                    ))),
                    Err(restore_error) => Err(PasteFailure::ClipboardStateUncertain(format!(
                        "{error} Vox also failed to restore the original clipboard: {restore_error}"
                    ))),
                };
            }
        }

        // Release our clipboard lock before sampling the sequence. The caller
        // will independently verify the transcript text before sending paste.
        drop(clipboard_guard);
        let sequence_after_publish = unsafe { GetClipboardSequenceNumber() };
        if sequence_after_publish == 0 {
            return Err(PasteFailure::TranscriptLeftOnClipboard(
                "Windows did not provide a valid clipboard sequence number after publishing the transcript. The transcript remains on the clipboard for manual pasting.".to_string(),
            ));
        }

        Ok(ClipboardTransaction {
            owner,
            sequence_after_publish,
            restore_allowed: true,
            restore_blocks,
        })
    }

    /// Re-opens and verifies the exact transcript while checking that the
    /// clipboard sequence remains stable across the read. This avoids false
    /// failures when clipboard monitoring services change metadata/ownership,
    /// while still refusing to paste a different clipboard item.
    fn verify_transcript_before_paste(
        owner: HWND,
        expected_text: &str,
    ) -> Result<u32, PasteFailure> {
        const VERIFY_ATTEMPTS: usize = 3;

        for attempt in 0..VERIFY_ATTEMPTS {
            let sequence_before = unsafe { GetClipboardSequenceNumber() };
            if sequence_before == 0 {
                return Err(PasteFailure::TranscriptLeftOnClipboard(
                    "Windows did not provide a valid clipboard sequence number. The transcript remains available in Vox.".to_string(),
                ));
            }

            let clipboard =
                ClipboardGuard::open(owner).map_err(PasteFailure::TranscriptLeftOnClipboard)?;
            let text_matches = clipboard_text_matches(expected_text)
                .map_err(PasteFailure::ClipboardStateUncertain)?;
            drop(clipboard);

            if !text_matches {
                return Err(PasteFailure::ClipboardChangedBeforePaste(
                    "The clipboard no longer contains the exact Vox transcript. Vox did not send the paste shortcut or restore over newer clipboard contents.".to_string(),
                ));
            }

            // Opening/reading the clipboard should not change its sequence. If
            // another app changes it during verification, retry from a fresh
            // sequence snapshot and read the text again.
            let sequence_after = unsafe { GetClipboardSequenceNumber() };
            if sequence_after == sequence_before
                && unsafe { GetClipboardSequenceNumber() } == sequence_after
            {
                return Ok(sequence_after);
            }

            if attempt + 1 < VERIFY_ATTEMPTS {
                thread::sleep(Duration::from_millis(8));
            }
        }

        Err(PasteFailure::ClipboardChangedBeforePaste(
            "The clipboard kept changing while Vox verified the transcript. Vox did not send the paste shortcut or overwrite the newer clipboard contents.".to_string(),
        ))
    }

    /// Confirms that CF_UNICODETEXT still contains exactly the transcript Vox
    /// published. Must be called while the Windows clipboard is open.
    fn clipboard_text_matches(expected_text: &str) -> Result<bool, String> {
        // SAFETY: the clipboard is open and CF_UNICODETEXT is being queried.
        let handle = unsafe { GetClipboardData(CF_UNICODETEXT) };
        if handle.is_null() {
            return Ok(false);
        }

        // SAFETY: CF_UNICODETEXT is represented by a movable global-memory block.
        let size = unsafe { GlobalSize(handle as HGLOBAL) };
        if size < 2 || size > MAX_SINGLE_FORMAT_BYTES || size % 2 != 0 {
            return Ok(false);
        }

        // SAFETY: the clipboard owns the handle and the clipboard is open.
        let source = unsafe { GlobalLock(handle as HGLOBAL) } as *const u8;
        if source.is_null() {
            return Err("Windows could not lock CF_UNICODETEXT.".to_string());
        }

        let bytes = unsafe { std::slice::from_raw_parts(source, size) };
        let mut utf16 = Vec::with_capacity(size / 2);
        for pair in bytes.chunks_exact(2) {
            let unit = u16::from_le_bytes([pair[0], pair[1]]);
            if unit == 0 {
                break;
            }
            utf16.push(unit);
        }
        // SAFETY: GlobalUnlock balances the successful GlobalLock above.
        unsafe {
            let _ = GlobalUnlock(handle as HGLOBAL);
        }

        let actual_text = String::from_utf16(&utf16)
            .map_err(|_| "The clipboard transcript is not valid UTF-16.".to_string())?;
        let normalized_expected = expected_text
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace('\n', "\r\n");

        Ok(actual_text == normalized_expected)
    }

    fn snapshot_open_clipboard() -> Result<Vec<ClipboardFormatSnapshot>, String> {
        let expected_count = unsafe { CountClipboardFormats() };
        if expected_count < 0 || expected_count as usize > MAX_CLIPBOARD_FORMATS {
            return Err("The existing clipboard has too many formats to preserve safely. Vox left it unchanged.".to_string());
        }

        let mut snapshots = Vec::with_capacity(expected_count as usize);
        let mut previous_format = 0_u32;
        let mut total_bytes = 0_usize;

        loop {
            let format = unsafe { EnumClipboardFormats(previous_format) };
            if format == 0 {
                break;
            }
            previous_format = format;

            if is_unsupported_handle_format(format) {
                return Err(format!(
                    "The existing clipboard contains object-backed format {format}, which Vox cannot safely duplicate. Your clipboard was not changed."
                ));
            }

            // SAFETY: the clipboard is open and format was returned by
            // EnumClipboardFormats. The returned handle remains clipboard-owned.
            let handle = unsafe { GetClipboardData(format) };
            if handle.is_null() {
                return Err(format!(
                    "Windows could not read clipboard format {format}. Vox left the clipboard unchanged."
                ));
            }

            // SAFETY: the format was checked against known non-HGLOBAL formats.
            let size = unsafe { GlobalSize(handle as HGLOBAL) };
            if size == 0 || size > MAX_SINGLE_FORMAT_BYTES {
                return Err(format!(
                    "Clipboard format {format} is not a supported memory-backed format or is too large. Vox left the clipboard unchanged."
                ));
            }

            total_bytes = total_bytes.saturating_add(size);
            if total_bytes > MAX_CLIPBOARD_SNAPSHOT_BYTES {
                return Err("The existing clipboard exceeds Vox's 64 MiB preservation limit. Vox left it unchanged.".to_string());
            }

            // SAFETY: handle is a clipboard-owned HGLOBAL and the clipboard is
            // open. Copy the bytes immediately; never retain the borrowed handle.
            let source = unsafe { GlobalLock(handle as HGLOBAL) } as *const u8;
            if source.is_null() {
                return Err(format!(
                    "Could not lock clipboard format {format}. Vox left it unchanged."
                ));
            }

            let bytes = unsafe { std::slice::from_raw_parts(source, size).to_vec() };
            // GlobalUnlock returns zero when the lock count reaches zero; that
            // is the normal success case and its return value is not diagnostic.
            unsafe {
                let _ = GlobalUnlock(handle as HGLOBAL);
            }

            snapshots.push(ClipboardFormatSnapshot { format, bytes });
        }

        if snapshots.len() != expected_count as usize {
            return Err("Vox could not enumerate every existing clipboard format. The clipboard was left unchanged.".to_string());
        }

        Ok(snapshots)
    }

    fn is_unsupported_handle_format(format: u32) -> bool {
        matches!(
            format,
            CF_BITMAP
                | CF_METAFILEPICT
                | CF_PALETTE
                | CF_ENHMETAFILE
                | CF_OWNERDISPLAY
                | CF_DSPBITMAP
                | CF_DSPMETAFILEPICT
                | CF_DSPENHMETAFILE
        )
    }

    fn build_transcript_clipboard_blocks(text: &str) -> Result<Vec<OwnedGlobalBlock>, String> {
        if text.contains('\0') {
            return Err("The transcript contains a null character and cannot be represented safely as clipboard text.".to_string());
        }

        // CF_UNICODETEXT uses UTF-16LE and CRLF line endings on Windows.
        let normalized = text
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace('\n', "\r\n");
        let mut utf16: Vec<u16> = normalized.encode_utf16().collect();
        utf16.push(0);
        let mut text_bytes = Vec::with_capacity(utf16.len() * 2);
        for code_unit in utf16 {
            text_bytes.extend_from_slice(&code_unit.to_le_bytes());
        }

        let mut blocks = Vec::with_capacity(4);
        blocks.push(OwnedGlobalBlock::from_bytes(CF_UNICODETEXT, &text_bytes)?);

        // Tell Windows to keep dictated content out of Clipboard History and
        // Cloud Clipboard. These names and DWORD semantics are documented by
        // Microsoft for registered clipboard formats.
        blocks.push(registered_privacy_block(
            "ExcludeClipboardContentFromMonitorProcessing",
            &[0, 0, 0, 0],
        )?);
        blocks.push(registered_privacy_block(
            "CanIncludeInClipboardHistory",
            &[0, 0, 0, 0],
        )?);
        blocks.push(registered_privacy_block(
            "CanUploadToCloudClipboard",
            &[0, 0, 0, 0],
        )?);

        Ok(blocks)
    }

    fn registered_privacy_block(name: &str, value: &[u8]) -> Result<OwnedGlobalBlock, String> {
        let mut wide: Vec<u16> = name.encode_utf16().collect();
        wide.push(0);
        // SAFETY: wide is NUL-terminated and remains valid for the call.
        let format = unsafe { RegisterClipboardFormatW(wide.as_ptr()) };
        if format == 0 {
            return Err(format!(
                "Windows could not register clipboard privacy format {name}."
            ));
        }
        OwnedGlobalBlock::from_bytes(format, value)
    }

    fn restore_blocks_while_open(blocks: &mut [OwnedGlobalBlock]) -> Result<(), String> {
        if unsafe { EmptyClipboard() } == 0 {
            return Err("Windows could not empty the temporary clipboard contents.".to_string());
        }

        for block in blocks {
            block.transfer_to_clipboard()?;
        }
        Ok(())
    }

    impl ClipboardTransaction {
        fn restore_if_unchanged(&mut self) -> Result<bool, String> {
            if !self.restore_allowed {
                return Ok(false);
            }

            // Check before opening, then again while the clipboard is locked.
            // The second check prevents a race with a user's copy operation.
            if unsafe { GetClipboardSequenceNumber() } != self.sequence_after_publish {
                return Ok(false);
            }

            let _clipboard = ClipboardGuard::open(self.owner)?;
            if unsafe { GetClipboardSequenceNumber() } != self.sequence_after_publish {
                return Ok(false);
            }

            restore_blocks_while_open(&mut self.restore_blocks)?;
            Ok(true)
        }
    }

    fn restore_delay_for_process(process_name: &str) -> Duration {
        if matches!(
            process_name,
            "mstsc.exe"
                | "wfica32.exe"
                | "selfserviceplugin.exe"
                | "vmware-view.exe"
                | "anydesk.exe"
                | "teamviewer.exe"
                | "tvnviewer.exe"
        ) {
            REMOTE_APP_RESTORE_DELAY
        } else if matches!(
            process_name,
            "winword.exe" | "outlook.exe" | "excel.exe" | "powerpnt.exe" | "whatsapp.exe"
        ) {
            OFFICE_APP_RESTORE_DELAY
        } else {
            DEFAULT_RESTORE_DELAY
        }
    }

    fn target_process_name(target: HWND) -> Option<String> {
        let mut process_id = 0_u32;
        // SAFETY: target is a window handle captured from the foreground window.
        unsafe {
            GetWindowThreadProcessId(target, &mut process_id);
        }
        if process_id == 0 {
            return None;
        }

        // SAFETY: PROCESS_QUERY_LIMITED_INFORMATION only requests permission to
        // query the executable path for the identified process.
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id) };
        if process.is_null() {
            return None;
        }

        let mut path = [0_u16; 1024];
        let mut length = path.len() as u32;
        // SAFETY: path has 1024 writable UTF-16 code units and length is its capacity.
        let success =
            unsafe { QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut length) };
        // SAFETY: process was returned by OpenProcess and is no longer needed.
        unsafe {
            CloseHandle(process);
        }

        if success == 0 || length == 0 {
            return None;
        }

        let full_path = String::from_utf16_lossy(&path[..length as usize]);
        full_path
            .rsplit(|character| character == '\\' || character == '/')
            .next()
            .map(str::to_string)
    }

    /// Use the standard Windows paste shortcut for every target. VS Code,
    /// Cursor and Windsurf use Ctrl+V by default; do not assume an alternate
    /// shortcut is enabled or mapped in the user's editor keybindings.
    fn paste_shortcut_keys(_process_name: &str) -> (u16, u16) {
        (VK_CONTROL, VK_V)
    }

    fn build_paste_inputs(process_name: &str) -> [INPUT; 4] {
        let (modifier, key) = paste_shortcut_keys(process_name);
        [
            keyboard_input(modifier, 0),
            keyboard_input(key, 0),
            keyboard_input(key, KEYEVENTF_KEYUP),
            keyboard_input(modifier, KEYEVENTF_KEYUP),
        ]
    }

    fn keyboard_input(virtual_key: u16, flags: u32) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: virtual_key,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn release_paste_keys(process_name: &str) {
        let (modifier, key) = paste_shortcut_keys(process_name);
        let cleanup = [
            keyboard_input(key, KEYEVENTF_KEYUP),
            keyboard_input(modifier, KEYEVENTF_KEYUP),
        ];
        // SAFETY: cleanup is a valid two-element INPUT array.
        unsafe {
            SendInput(
                cleanup.len() as u32,
                cleanup.as_ptr(),
                size_of::<INPUT>() as i32,
            );
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn paste_shortcut_is_ctrl_down_v_down_v_up_ctrl_up() {
            let inputs = build_paste_inputs("notepad.exe");
            let keys: Vec<KEYBDINPUT> = inputs
                .iter()
                .map(|input| unsafe { input.Anonymous.ki })
                .collect();

            assert_eq!(keys.len(), 4);
            assert_eq!(keys[0].wVk, VK_CONTROL);
            assert_eq!(keys[0].dwFlags, 0);
            assert_eq!(keys[1].wVk, VK_V);
            assert_eq!(keys[1].dwFlags, 0);
            assert_eq!(keys[2].wVk, VK_V);
            assert_eq!(keys[2].dwFlags, KEYEVENTF_KEYUP);
            assert_eq!(keys[3].wVk, VK_CONTROL);
            assert_eq!(keys[3].dwFlags, KEYEVENTF_KEYUP);
        }

        #[test]
        fn uses_ctrl_v_for_supported_code_editors() {
            for process_name in ["code.exe", "cursor.exe", "windsurf.exe"] {
                let inputs = build_paste_inputs(process_name);
                let keys: Vec<KEYBDINPUT> = inputs
                    .iter()
                    .map(|input| unsafe { input.Anonymous.ki })
                    .collect();

                assert_eq!(keys[0].wVk, VK_CONTROL, "{process_name}");
                assert_eq!(keys[1].wVk, VK_V, "{process_name}");
                assert_eq!(keys[2].wVk, VK_V, "{process_name}");
                assert_eq!(keys[2].dwFlags, KEYEVENTF_KEYUP, "{process_name}");
                assert_eq!(keys[3].wVk, VK_CONTROL, "{process_name}");
                assert_eq!(keys[3].dwFlags, KEYEVENTF_KEYUP, "{process_name}");
            }
        }

        #[test]
        fn uses_ctrl_v_for_general_windows_applications() {
            let inputs = build_paste_inputs("notepad.exe");
            let keys: Vec<KEYBDINPUT> = inputs
                .iter()
                .map(|input| unsafe { input.Anonymous.ki })
                .collect();

            assert_eq!(keys[0].wVk, VK_CONTROL);
            assert_eq!(keys[1].wVk, VK_V);
        }

        #[test]
        fn selects_ctrl_v_for_all_supported_applications() {
            for process_name in ["code.exe", "cursor.exe", "windsurf.exe", "notepad.exe"] {
                assert_eq!(paste_shortcut_keys(process_name), (VK_CONTROL, VK_V));
            }
        }

        #[test]
        fn recognizes_object_backed_clipboard_formats_as_unsafe_to_duplicate() {
            assert!(is_unsupported_handle_format(CF_BITMAP));
            assert!(is_unsupported_handle_format(CF_ENHMETAFILE));
            assert!(!is_unsupported_handle_format(CF_UNICODETEXT));
        }

        #[test]
        fn windows_line_endings_are_normalized() {
            let normalized = "first\nsecond\rthird\r\nfourth"
                .replace("\r\n", "\n")
                .replace('\r', "\n")
                .replace('\n', "\r\n");
            assert_eq!(normalized, "first\r\nsecond\r\nthird\r\nfourth");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn insertion_result_serializes_with_camel_case_status_and_message() {
        let result = TextInsertionResult {
            status: "inserted".to_string(),
            message: "Paste shortcut sent".to_string(),
        };

        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["status"], "inserted");
        assert_eq!(value["message"], "Paste shortcut sent");
    }
}


