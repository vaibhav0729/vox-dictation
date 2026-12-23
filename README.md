# Vox

**Open-source voice dictation for Windows.**

Vox lets you speak directly into the app you are already using. Press the global shortcut once to start listening, speak naturally, and press it again (or click **Done**) to finish. Vox streams your microphone audio to OpenAI Realtime, formats the transcript for the context you are working in, and inserts the result into the active window.

---

## Features

- **Global toggle shortcut**: Press `Ctrl + Shift + Space` from any Windows app to start and finish dictation.
- **Floating dictation overlay**: Draggable, non-focus-stealing overlay with a live audio-reactive waveform, processing indicators, quick format switcher, **Discard**, and **Done** actions.
- **Context & formatting modes**:
  - **General**: Natural punctuation and readable sentences.
  - **Email**: Formats spoken greetings, body paragraphs, and sign-offs without inventing content.
  - **Developer**: Preserves technical terms, file paths, CLI flags, and code identifiers without wrapping prose in markdown code fences.
  - **Prompt**: Preserves instructions, constraints, and requirements cleanly without executing or answering them.
  - **Notes**: Turns spoken lists and tasks into tidy bullets while keeping ordinary prose as prose.
- **Configurable cleanup effort & Faithful mode**: Choose **None**, **Low**, or **Medium** reasoning effort for transcript cleanup, or enable **Faithful mode** to keep your exact recognized words and order.
- **Personal vocabulary**: Store custom names, acronyms, and technical terms locally as spelling hints for cleanup.
- **Local activity & app breakdown**: Track dictation time, session count, word estimates, and optional foreground app usage locally on your device.
- **System tray, autostart & background alerts**: Closes to the Windows system tray, supports silent `--minimized` launch at startup, prevents duplicate instances, and shows native Windows notifications if an error occurs while Vox is in the background.
- **Offline & quota awareness**: Live OpenAI API key verification before saving, automatic offline detection with dictation lockouts, and clear quota/spend-limit alerts.

---

## Install (Windows)

Download the latest installer from [GitHub Releases](https://github.com/vaibhav0729/vox-dictation/releases):

- **`Vox_0.1.0_x64-setup.exe`** (Recommended — NSIS per-user installer)
- **`Vox_0.1.0_x64_en-US.msi`** (MSI installer)

> **Note:** `v0.1.0` builds are currently unsigned while code signing via [SignPath.io](https://signpath.io) (**SignPath Foundation**) is being set up.

Launch Vox, open **Settings**, and save your own OpenAI API key (`platform.openai.com/api-keys`).

---

## Data, Privacy & Security

- **Bring your own API key**: Vox does not include a shared API key or proxy server. Audio is streamed directly from your device to OpenAI Realtime using your key, and usage is billed to your OpenAI account.
- **Native credential storage**: Your OpenAI API key is verified with OpenAI before saving and stored in **Windows Credential Manager** (`io.github.vaibhav0729.vox`). The key is loaded only in Rust and is never exposed to the frontend.
- **No transcript history**: Vox does not persist a history of your dictated transcripts. Audio is kept in memory only for the active capture and most recent capture (for optional **Export WAV**).
- **Local-only preferences & usage**: Personal vocabulary and usage summaries are stored locally on your device.
- **Optional browser context**: When automatic mode detection and browser screen context are enabled, Vox may send the foreground app name/executable (and for browsers, one active-window screenshot and hostname) to OpenAI to choose the formatting mode. Nothing is saved to disk.
- **Hardened WebView**: Runs with a strict Tauri Content Security Policy (CSP) and least-privilege capability scopes.

---

## Run & Build from Source

**Prerequisites**: Windows 10/11, Node.js (npm), Rust toolchain (`rustup`), and [Tauri 2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/).

```powershell
# Install frontend dependencies
npm install

# Run in development mode
npx tauri dev

# Lint, typecheck, and build frontend
npm run lint
npm run build

# Run Rust unit tests
cd src-tauri
cargo test --no-fail-fast
cd ..

# Build Windows installers (.exe and .msi)
npx tauri build
```

---

## Known Limits

- **Windows-first**: Global text insertion and foreground context detection are implemented for Windows.
- **Internet & OpenAI required**: Vox requires an active internet connection and a valid OpenAI API key with available quota.
- **Elevated / remote windows**: Windows UIPI blocks paste input into elevated (Administrator) windows unless Vox is run at the same privilege level; Vox preserves the transcript in the app and clipboard if insertion fails.

---

## Contributing

Issues and pull requests are welcome. Please open an issue before starting large changes so we can align on scope and Windows compatibility.

---

## License

MIT License — see [LICENSE](LICENSE).
