# Vox

**Developer-focused desktop voice dictation for Windows.**

Vox is a Windows-first desktop application that lets you dictate into the application you're already using. Hold a configurable global shortcut, speak naturally, release it, and insert the transcript at your cursor. Optional context-aware refinement helps format speech for development, email, general writing, and prompts.

> Status: Planning / early development. Features described here are targets, not claims of completed functionality.

## Product goals

- Global push-to-talk dictation
- Realtime speech transcription
- Floating recording indicator and waveform
- Developer-aware vocabulary and personal dictionary
- Optional text refinement with raw transcript preserved
- Native text insertion with clipboard fallback
- Local dictation history and settings
- BYOK transcription credentials

## Planned technology

- Tauri 2, React, TypeScript
- Rust native runtime
- CPAL / WASAPI audio capture
- WebSocket transcription provider
- SQLite local persistence
- Windows Credential Manager
- Windows native Unicode text input

## Repository layout

```text
vox-dictation/
├── docs/
│   └── VOX_PRODUCT_PLAN.txt
├── README.md
└── LICENSE
```

## Project plan

See [`docs/VOX_PRODUCT_PLAN.txt`](docs/VOX_PRODUCT_PLAN.txt) for the product scope, architecture decisions, implementation sequence, testing strategy, privacy requirements, and release checklist.

## Development status

The first milestone is a technical spike proving the complete path:

`Global shortcut -> microphone capture -> audio encoding -> transcription -> transcript`

The project should not be described as production-ready until the Windows installer, native text insertion, error handling, and release checks have been verified.

## Privacy principles

- Microphone capture is explicit and user-controlled.
- Raw audio is not persisted by default.
- API credentials stay in the operating system credential store.
- Transcript history is local and user-deletable.
- No shared API key is bundled with the application.

## License

MIT. See [LICENSE](LICENSE).
