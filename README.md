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

## Data and privacy

Vox is cloud-based in its current form. During dictation, microphone audio is streamed to OpenAI for transcription. You provide and pay for your own OpenAI API key; Vox does not provide a shared API key or its own transcription backend.

The API key is stored in Windows Credential Manager and is used by the native Rust runtime. Vox does not intentionally save the recording as a file automatically. Audio is held in memory for the active capture and most recent completed capture; choosing **Export WAV** writes that recording to a file. Transcript history is not currently implemented. The Windows insertion flow temporarily uses the clipboard to paste text and attempts to restore its previous contents.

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
- Vocabulary management, context-aware rewriting, transcript history, and multi-provider support are not yet part of the current app.
- Text insertion depends on the destination app accepting Windows paste input. Elevated apps and remote sessions can behave differently; Vox keeps the transcript available if insertion fails.
- The product plan is evolving. No release-readiness or broad compatibility claim is made yet.

## Contributing

Vox is an open-source project. The current requirements and contribution process are being established. Please open an issue before starting large changes so the work can be aligned with the Windows-first scope.

## License

MIT. See [LICENSE](LICENSE).
