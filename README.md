# Vox

**Open-source Windows dictation for technical work.**

Vox lets you speak into the app you are already using. Press the global shortcut once to start recording, speak, then press it again to stop. Vox streams audio to OpenAI for transcription and inserts the finished transcript into the app that was active when you started.

Vox is in early development. The current build is an experimental Windows desktop app, not a production release. See [the V1 requirements](docs/VOX_V1_REQUIREMENTS.md) for the agreed scope, priorities, and acceptance criteria.

## Current capabilities

- Global toggle shortcut: **Ctrl + Shift + Space** (press once to start, again to stop)
- Windows microphone capture and live OpenAI Realtime transcription
- Floating recording status indicator
- Automatic insertion into the original foreground app, with clipboard recovery when insertion cannot complete
- OpenAI API key stored in Windows Credential Manager
- Transcript copy and explicit WAV export for the most recent capture
- Personal vocabulary stored locally and used as spelling hints during regular transcript cleanup
- Faithful mode that permits punctuation and capitalization changes while guarding against word substitutions
- Usage overview stored locally, including an optional app breakdown

## Data and privacy

Vox is cloud-based in its current form. During dictation, microphone audio is streamed to OpenAI for transcription. You provide and pay for your own OpenAI API key; Vox does not provide a shared API key or its own transcription backend.

The API key is stored in Windows Credential Manager and is used by the native Rust runtime. Vox does not intentionally save the recording as a file automatically. Audio is held in memory for the active capture and most recent completed capture; choosing **Export WAV** writes that recording to a file. Transcript history is not currently implemented. The Windows insertion flow temporarily uses the clipboard to paste text and attempts to restore its previous contents.

When regular transcript cleanup is enabled, Vox sends the final transcript and your personal vocabulary terms to OpenAI for punctuation, clear corrections, list formatting, and spelling hints. Faithful mode sends the transcript for punctuation and capitalization, but not the vocabulary list; it rejects cleanup results that change the recognized word sequence. The original transcription remains available in the Dictation page when cleanup changes it. Vocabulary and usage data are stored locally and are not synced.

OpenAI processes audio under its API terms and data controls. Review OpenAI's current policies before using Vox with sensitive information. Vox's local behavior and OpenAI's retention behavior are separate.

## Run from source

Prerequisites: Node.js/npm, the Rust toolchain, and the Windows build prerequisites required by Tauri 2.

```powershell
npm install
npx tauri dev
```

Launch Vox, open **Settings**, save an OpenAI API key, then focus a text field in another app and press **Ctrl + Shift + Space** to start dictation. Press the shortcut again to stop. The transcript is inserted into the app that was foreground when dictation started.

To build the frontend by itself:

```powershell
npm run build
```

## Known limits

- Windows is the supported desktop platform; native text insertion is Windows-specific.
- OpenAI Realtime is the only transcription provider. An internet connection and a valid API key are required.
- Dictation is toggle-based by design. The shortcut's key release does not stop recording.
- Vocabulary hints apply during regular cleanup only. They cannot guarantee that the transcription model will recognize a misheard name or technical term correctly.
- Faithful mode prevents cleanup from changing recognized words, but it cannot repair mistakes already present in the transcription model's raw result.
- Transcript history, advanced per-app context modes, and multi-provider support are not currently implemented.
- Text insertion depends on the destination app accepting Windows paste input. Elevated apps and remote sessions can behave differently; Vox keeps the transcript available if insertion fails.
- The product plan is evolving. No release-readiness or broad compatibility claim is made yet.

## Contributing

Vox is an open-source project. The current requirements and contribution process are being established. Please open an issue before starting large changes so the work can be aligned with the Windows-first scope.

## License

MIT. See [LICENSE](LICENSE).
