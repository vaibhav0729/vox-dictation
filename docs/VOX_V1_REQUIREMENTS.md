# Vox V1 Product Requirements

**Decision status:** Working baseline, 14 December 2026  
**Primary platform:** Windows 10 and 11  
**Primary user:** Developers and other technical writers

## Product promise

Vox is an open-source Windows dictation companion for technical work. It should turn speech into faithful, readable text and put it into the application where the user started dictating, with technical terms handled carefully and failures easy to recover from.

The product competes on the quality of this end-to-end workflow: activation, audio capture, transcription, transcript handling, and insertion. Speech recognition quality by itself is not enough.

## Product decisions

- Vox is **cloud-based for the current release** and uses the OpenAI Realtime transcription API.
- Users bring their own OpenAI API key. Vox will not bundle a shared key or operate a transcription backend in this phase.
- The global shortcut is **toggle by design**: first press starts dictation; second press stops it. Key release does not stop recording.
- Windows is the release target. Other platforms are out of scope until the Windows workflow is dependable.
- Audio sent for transcription goes to OpenAI. Vox must describe this clearly and distinguish provider handling from Vox's local storage behavior.
- The key stays in Windows Credential Manager and is accessed only by native Rust code.

## V1 scope

### P0: dependable dictation loop

1. **Activation:** Ctrl + Shift + Space starts or stops one session. The UI and floating indicator clearly show idle, connecting, listening, finalizing, inserting, complete, and error states.
2. **Target preservation:** Capture the foreground target when dictation starts. Showing the overlay must not take focus. Insert only when the original target is still valid and foreground.
3. **Audio:** Start microphone capture only after the transcription session is configured. Handle missing or denied microphones, device errors, overlong capture, and audio queue failures without leaving the app stuck in a recording state.
4. **Transcription:** Show partial text separately from the final committed transcript. Handle timeout, invalid credentials, provider errors, disconnects, empty results, and cancellation. Do not duplicate partial text when final text arrives.
5. **Insertion and recovery:** Attempt insertion into the original foreground app. If it cannot be completed, keep the transcript visible and offer copy/retry guidance. Never claim insertion succeeded solely because Windows accepted a simulated key event; communicate the practical uncertainty.
6. **Credentials:** Save, replace, check, and delete the OpenAI key through Windows Credential Manager. Never return the secret to React, put it in browser storage, or log it.
7. **Audio retention:** Do not automatically save audio files. Keep only the in-memory capture needed for the current session and the explicit WAV export feature. Starting a new capture replaces the previous in-memory capture.
8. **Distribution truth:** Call the app experimental until the acceptance criteria below are verified on the supported Windows setup.

### P1: developer differentiation before broad public release

- Editable personal vocabulary for names, frameworks, packages, identifiers, and acronyms.
- Faithful/literal mode that preserves commands and technical terms instead of freely rewriting them.
- Optional cleanup modes, with raw transcript preserved and recoverable whenever cleanup fails or changes meaning.
- Windows compatibility coverage across Notepad, VS Code, a browser text field, a terminal, and at least one Office app; document known exceptions.
- First-run setup that explains key entry, microphone access, cloud processing, shortcut behavior, and common failures.

### Explicitly out of scope for this phase

- Local/offline transcription
- Additional cloud transcription providers or a Vox-hosted backend
- Screen capture or automatic reading of active-window content
- Meeting recording, accounts, cloud sync, billing, or team administration
- Voice commands that execute shell commands or operate other apps
- Cross-platform releases

## Interaction and state requirements

The toggle contract is simple and consistent:

| Action | Expected behavior |
|---|---|
| Press shortcut while idle | Capture the current external foreground target; show connecting/listening; start capture after the provider session is ready |
| Release shortcut | No state change |
| Press shortcut while connecting/listening | Stop capture once, flush queued audio, commit transcription, then insert the final result |
| Press while finalizing/inserting | Ignore it or show a clear busy state; never start a second overlapping session |
| Cancel or fatal error | Stop microphone/network work, clear the pending target, preserve any transcript already received, and return to an actionable state |

Rust remains authoritative for microphone, WebSocket, credentials, foreground target, and insertion. React renders native state and events; it must not invent a competing lifecycle.

## Acceptance criteria

The first public release is not ready until all of these are demonstrated on a clean supported Windows setup:

- A first shortcut press starts exactly one capture and the second stops it; release alone does not stop it.
- The overlay and main window do not steal focus from the target app.
- A short dictation produces a readable final transcript and inserts once into the app active at start.
- Partial and final events never appear duplicated in the preview or inserted text.
- Copy/recovery remains available when insertion fails, the target changes, or the destination runs elevated.
- Missing microphone, denied access, bad API key, network loss, provider timeout, empty speech, and app cancellation produce understandable states and leave no phantom active session.
- User credentials are absent from frontend state, local storage, logs, and project files.
- No audio file is written unless the user explicitly exports WAV.
- Latency and accuracy are measured on a documented sample, including technical speech, identifiers, acronyms, and noisy/mixed-accent speech.
- The supported target-app matrix, setup steps, data flow, and known limitations are documented in the README.

Before setting numeric release targets for latency or accuracy, capture a baseline on representative hardware and audio. Report word error rate together with technical-term correctness and meaning-preservation; a general WER number can hide the errors developers care about.

## Work sequence

1. **Baseline and close the loop:** reconcile the legacy planning doc, document current behavior, inspect the native/frontend lifecycle together, and define a repeatable Windows app matrix.
2. **Harden P0:** resolve concrete lifecycle, recovery, focus, and insertion gaps; validate manually against the acceptance criteria.
3. **Add P1 developer value:** vocabulary and faithful mode first, then optional reversible cleanup. Keep every change traceable to a measurable quality improvement.
4. **Prepare public alpha:** onboarding, README/privacy explanation, supported-platform statement, release packaging, issue templates, and a small user trial.

## Success measures

Track these during the alpha; set thresholds after establishing a baseline:

- Successful start/stop and insertion rate by target app
- Median and tail time from activation to ready, and stop to inserted text
- Recovery rate after network/provider/insertion errors
- Technical-term accuracy and semantic changes caused by cleanup
- Repeat usage and the most common correction/failure reasons from consenting testers

## Privacy/data flow summary

1. Vox captures microphone audio only after the user activates the shortcut.
2. The native client authenticates to OpenAI with the API key in Windows Credential Manager and streams processed audio to OpenAI Realtime.
3. Transcript events return to the Vox desktop client; the final transcript is inserted into the original target when possible.
4. Vox currently does not implement transcript history. Audio remains in native memory for the current and most recent capture, and the user can explicitly export the latest capture to a WAV file.
5. Text insertion temporarily stages transcript text through the Windows clipboard and attempts to restore the previous clipboard contents. Clipboard managers and target apps may affect this behavior.

This describes Vox behavior. OpenAI's handling of API requests is governed by OpenAI's current API terms, retention settings, and applicable policies.
