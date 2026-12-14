
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import DictationOverlay from './DictationOverlay'
import './App.css'

type AudioLevelEvent = {
  rms: number
  peak: number
}


type AudioCaptureSummary = {
  inputSampleRate: number
  outputSampleRate: number
  inputChannels: number
  outputChannels: number
  inputFrameCount: number
  outputSampleCount: number
  pcmBytes: number
  durationMs: number
  droppedFrames: number
  truncated: boolean
  transcriptionError?: string | null
}

type CaptureSource = 'manual' | 'shortcut'
type AppView = 'dictation' | 'settings'
type TranscriptionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'finalizing'
  | 'inserting'
  | 'completed'
  | 'cancelled'
  | 'disconnected'
  | 'error'

type TranscriptionDeltaEvent = {
  itemId?: string | null
  delta: string
}

type TranscriptionCompletedEvent = {
  itemId?: string | null
  transcript: string
}

type TextInsertionResult = {
  status: 'inserted' | 'copied' | 'error'
  message: string
}

type ThemeMode = 'system' | 'light' | 'dark'

function readThemeMode(): ThemeMode {
  try {
    const savedTheme = localStorage.getItem('vox.theme')
    if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
      return savedTheme
    }
  } catch {
    // Keep the app usable when local storage is unavailable.
  }

  return 'system'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function MicrophoneIcon({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="2" width="6" height="13" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v4M9 22h6" />
    </svg>
  )
}

function DictationIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <path d="M12 3v18M7 8v8M17 7v10M3 10v4M21 9v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" stroke="currentColor" strokeWidth="1.7" />
      <path d="m19.2 13.5 1.1.8-1.5 2.6-1.3-.5a7.7 7.7 0 0 1-1.5.9l-.2 1.4h-3l-.3-1.4a7.7 7.7 0 0 1-1.6-.7l-1.2.6-1.7-2.5 1.1-.9a7 7 0 0 1-.1-1.8l-1.1-.8 1.5-2.6 1.3.5a7.7 7.7 0 0 1 1.5-.9l.2-1.4h3l.3 1.4a7.7 7.7 0 0 1 1.6.7l1.2-.6 1.7 2.5-1.1.9a7 7 0 0 1 .1 1.8Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  )
}

function ThemeIcon({ theme }: { theme: ThemeMode }) {
  if (theme === 'light') {
    return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.7" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
  }

  if (theme === 'dark') {
    return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><path d="M19.2 15.4A8 8 0 0 1 8.6 4.8 8 8 0 1 0 19.2 15.4Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>
  }

  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" strokeWidth="1.7" /><path d="M8 21h8m-4-4v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
}

function MainApp() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemeMode)
  const [captureSummary, setCaptureSummary] =
    useState<AudioCaptureSummary | null>(null)
  const [micActive, setMicActive] = useState(false)
  const [micStarting, setMicStarting] = useState(false)
  const [micError, setMicError] = useState<string | null>(null)
  const [micLevel, setMicLevel] = useState(0)

  const [captureSource, setCaptureSource] = useState<CaptureSource | null>(null)

  const captureSourceRef = useRef<CaptureSource | null>(null)
  const commandQueueRef = useRef<Promise<void>>(Promise.resolve())
  const [micWarning, setMicWarning] = useState<string | null>(null)
  const shortcutActiveRef = useRef(false)
  const shortcutToggleVersionRef = useRef(0)


  const [isExportingWav, setIsExportingWav] = useState(false)
  const [exportedWavPath, setExportedWavPath] =
    useState<string | null>(null)
  const [wavExportError, setWavExportError] =
    useState<string | null>(null)

  const [currentView, setCurrentView] = useState<AppView>('dictation')
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [isSavingApiKey, setIsSavingApiKey] = useState(false)
  const [isRemovingApiKey, setIsRemovingApiKey] = useState(false)
  const [apiKeyError, setApiKeyError] = useState<string | null>(null)
  const [apiKeyNotice, setApiKeyNotice] = useState<string | null>(null)
  const [transcriptionStatus, setTranscriptionStatus] =
    useState<TranscriptionStatus>('idle')
  const [transcript, setTranscript] = useState('')
  const [transcriptPartial, setTranscriptPartial] = useState('')
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null)
  const [textInsertionResult, setTextInsertionResult] =
    useState<TextInsertionResult | null>(null)
  const [dictationSoundsEnabled, setDictationSoundsEnabled] = useState(() => {
    try {
      return localStorage.getItem('vox.dictationSoundsEnabled') !== 'false'
    } catch {
      return true
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('vox.dictationSoundsEnabled', String(dictationSoundsEnabled))
    } catch {
      // Sound preference persistence is optional; keep the in-memory setting.
    }
  }, [dictationSoundsEnabled])

  useEffect(() => {
    try {
      localStorage.setItem('vox.theme', themeMode)
    } catch {
      // Theme remains available for the current session if storage is blocked.
    }
  }, [themeMode])

  // Serialize native microphone commands to prevent start/stop races.
  const enqueueCaptureCommand = useCallback(
    (operation: () => Promise<void>) => {
      commandQueueRef.current = commandQueueRef.current.then(
        operation,
        operation,
      )
    },
    [],
  )

  const startCapture = useCallback(
    (source: CaptureSource) => {
      enqueueCaptureCommand(async () => {
        if (captureSourceRef.current !== null) return

        if (apiKeyConfigured !== true) {
          setMicError(
            apiKeyConfigured === false
              ? 'Add your OpenAI API key in Settings before starting dictation.'
              : 'Vox is still checking whether an OpenAI API key is configured.',
          )
          if (apiKeyConfigured === false) setCurrentView('settings')
          return
        }

        setMicStarting(true)
        setMicError(null)
        setMicWarning(null)
        setTranscriptionError(null)
        setTextInsertionResult(null)
        setTranscriptionStatus('connecting')
        setTranscript('')
        setTranscriptPartial('')
        setExportedWavPath(null)
        setWavExportError(null)

        let transcriptionStarted = false

        try {
          setCaptureSummary(null)

          // Show a non-activating indicator near the target caret/cursor while
          // the Realtime session is being prepared.
          try {
            await invoke('show_dictation_overlay')
          } catch (error) {
            // The main dictation workflow must still work if the overlay fails,
            // but surface the problem instead of silently hiding the indicator failure.
            setMicWarning(`Floating dictation indicator unavailable: ${errorMessage(error)}`)
          }

          // Establish and configure the authenticated Realtime session first.
          await invoke('start_transcription', { source })
          transcriptionStarted = true
          setTranscriptionStatus('connected')

          // start_microphone attaches its processing worker to that session.
          await invoke('start_microphone')

          captureSourceRef.current = source
          setCaptureSource(source)
          setMicActive(true)

          void invoke('set_dictation_overlay_state', { state: 'listening' }).catch(() => undefined)
          if (dictationSoundsEnabled) {
            void invoke('play_dictation_sound', { kind: 'start' }).catch(() => undefined)
          }
        } catch (error) {
          if (transcriptionStarted) {
            try {
              await invoke('cancel_transcription')
            } catch {
              // Preserve the original startup error.
            }
          }
          try {
            await invoke('clear_text_insertion_target')
          } catch {
            // Preserve the original startup error.
          }

          setTranscriptionStatus('error')
          setMicError(errorMessage(error))
          setMicLevel(0)
          void invoke('set_dictation_overlay_state', { state: 'error' }).catch(() => undefined)
          setTimeout(() => {
            void invoke('hide_dictation_overlay').catch(() => undefined)
          }, 2600)
        } finally {
          setMicStarting(false)
        }
      })
    },
    [apiKeyConfigured, dictationSoundsEnabled, enqueueCaptureCommand],
  )

  const stopCapture = useCallback(
    (expectedSource?: CaptureSource, providerFailure?: 'error' | 'disconnected') => {
      enqueueCaptureCommand(async () => {
        const activeSource = captureSourceRef.current

        if (activeSource === null) return
        if (expectedSource && activeSource !== expectedSource) return

        setMicStarting(true)

        try {
          // Stop capture and join the audio worker first. This guarantees all
          // queued PCM batches are handed to the Realtime sender before commit.
          const summary = await invoke<AudioCaptureSummary>('stop_microphone')
          setCaptureSummary(summary)

          captureSourceRef.current = null
          setCaptureSource(null)
          setMicActive(false)
          setMicLevel(0)
          shortcutActiveRef.current = false

          if (providerFailure) {
            const message = providerFailure === 'disconnected'
              ? 'OpenAI Realtime disconnected. Recording stopped; the captured audio is available for WAV export.'
              : 'OpenAI Realtime failed. Recording stopped; the captured audio is available for WAV export.'
            setTranscriptionError(message)
            setTranscriptionStatus(providerFailure)
            void invoke('set_dictation_overlay_state', { state: 'error' }).catch(() => undefined)
            setTimeout(() => {
              void invoke('hide_dictation_overlay').catch(() => undefined)
            }, 3000)
            try {
              await invoke('cancel_transcription')
            } catch {
              // The Realtime session may already have closed.
            }
            return
          }

          void invoke('set_dictation_overlay_state', { state: 'transcribing' }).catch(() => undefined)
          if (dictationSoundsEnabled) {
            void invoke('play_dictation_sound', { kind: 'stop' }).catch(() => undefined)
          }

          if (summary.transcriptionError) {
            setTranscriptionError(summary.transcriptionError)
            setTranscriptionStatus('error')
            void invoke('set_dictation_overlay_state', { state: 'error' }).catch(() => undefined)
            setTimeout(() => {
              void invoke('hide_dictation_overlay').catch(() => undefined)
            }, 3000)
            try {
              await invoke('cancel_transcription')
            } catch {
              // The Realtime session may already have closed.
            }
            return
          }

          setTranscriptionStatus('finalizing')
          await invoke('commit_transcription')
        } catch (error) {
          setMicError(errorMessage(error))
          setTranscriptionError(errorMessage(error))
          setTranscriptionStatus('error')
          void invoke('set_dictation_overlay_state', { state: 'error' }).catch(() => undefined)
          setTimeout(() => {
            void invoke('hide_dictation_overlay').catch(() => undefined)
          }, 3000)
          try {
            await invoke('cancel_transcription')
          } catch {
            // The Realtime session may already have closed.
          }
        } finally {
          setMicStarting(false)
        }
      })
    },
    [dictationSoundsEnabled, enqueueCaptureCommand],
  )


  const copyTranscriptToClipboard = async () => {
    if (!transcript.trim()) return

    try {
      await invoke('copy_transcript_to_clipboard', { transcript })
      setTextInsertionResult({
        status: 'copied',
        message: 'Transcript copied to the clipboard.'
      })
    } catch (error) {
      setTextInsertionResult({
        status: 'error',
        message: errorMessage(error)
      })
    }
  }

  const exportLastCaptureWav = async () => {
    if (isExportingWav) return

    setIsExportingWav(true)
    setWavExportError(null)
    setExportedWavPath(null)

    try {
      const path = await invoke<string>('export_last_capture_wav')
      setExportedWavPath(path)
    } catch (error) {
      setWavExportError(errorMessage(error))
    } finally {
      setIsExportingWav(false)
    }
  }

  const saveApiKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const apiKey = apiKeyInput.trim()
    if (!apiKey) {
      setApiKeyError('Enter your OpenAI API key first.')
      setApiKeyNotice(null)
      return
    }

    setIsSavingApiKey(true)
    setApiKeyError(null)
    setApiKeyNotice(null)

    try {
      await invoke('save_openai_api_key', { apiKey })
      setApiKeyConfigured(true)
      setApiKeyInput('')
      setShowApiKey(false)
      setApiKeyNotice('API key saved securely on this device.')
    } catch (error) {
      setApiKeyError(errorMessage(error))
    } finally {
      setIsSavingApiKey(false)
    }
  }

  const removeApiKey = async () => {
    if (isRemovingApiKey) return

    setIsRemovingApiKey(true)
    setApiKeyError(null)
    setApiKeyNotice(null)

    try {
      await invoke('delete_openai_api_key')
      setApiKeyConfigured(false)
      setApiKeyInput('')
      setShowApiKey(false)
      setApiKeyNotice('Saved API key removed from this device.')
    } catch (error) {
      setApiKeyError(errorMessage(error))
    } finally {
      setIsRemovingApiKey(false)
    }
  }

  const toggleShortcutCapture = useCallback(() => {
    const shouldStart = !shortcutActiveRef.current

    shortcutActiveRef.current = shouldStart

    const version = ++shortcutToggleVersionRef.current

    if (shouldStart) {
      startCapture('shortcut')

      // Reconcile the shortcut UI if microphone startup failed.
      void commandQueueRef.current.then(() => {
        if (shortcutToggleVersionRef.current !== version) return

        if (captureSourceRef.current !== 'shortcut') {
          shortcutActiveRef.current = false
        }
      })
    } else {
      stopCapture('shortcut')
    }
  }, [startCapture, stopCapture])

  const handleMicrophoneClick = () => {
    if (micStarting || captureSource === 'shortcut') return

    if (captureSource === 'manual') {
      stopCapture('manual')
    } else {
      startCapture('manual')
    }
  }

  // Read only whether a key exists. The secret itself stays in the native credential store.
  useEffect(() => {
    let cancelled = false

    invoke<boolean>('has_openai_api_key')
      .then((configured) => {
        if (!cancelled) setApiKeyConfigured(configured)
      })
      .catch((error: unknown) => {
        if (!cancelled) setApiKeyError(errorMessage(error))
      })

    return () => {
      cancelled = true
    }
  }, [])

  // Subscribe to microphone levels, microphone errors and native PTT events.
  useEffect(() => {
    let disposed = false
    let unlisteners: Array<() => void> = []

    async function subscribe() {
      try {
        const stops = await Promise.all([
          listen<AudioLevelEvent>('audio-level', (event) => {
            if (disposed) return
            setMicLevel(Math.min(1, Math.max(0, event.payload.rms)))
          }),

          listen<string>('microphone-error', (event) => {
            if (disposed) return
            setMicError(event.payload)
            setMicLevel(0)
          }),

          listen<string>('push-to-talk', (event) => {
            if (disposed || event.payload !== 'pressed') return

            toggleShortcutCapture()
          }),
          listen<string>('audio-xrun', () => {
            if (disposed) return
            setMicWarning(
              'The microphone briefly paused. Try again if any words are missing.'
            )
          }),

          listen<TranscriptionDeltaEvent>('transcription-delta', (event) => {
            if (disposed) return
            setTranscriptPartial((current) => current + event.payload.delta)
          }),

          listen<TranscriptionCompletedEvent>('transcription-completed', (event) => {
            if (disposed) return
            setTranscript(event.payload.transcript)
            setTranscriptPartial('')
            setTranscriptionError(null)
            setTranscriptionStatus('inserting')
          }),

          listen<TextInsertionResult>('text-insertion-result', (event) => {
            if (disposed) return
            setTextInsertionResult(event.payload)
          }),

          listen<string>('transcription-status', (event) => {
            if (disposed) return
            const next = event.payload as TranscriptionStatus
            setTranscriptionStatus(next)
            if ((next === 'error' || next === 'disconnected') && captureSourceRef.current !== null) {
              stopCapture(undefined, next)
            }
          }),

          listen<string>('transcription-error', (event) => {
            if (disposed) return
            setTranscriptionError(event.payload)
            setTranscriptionStatus('error')
          }),
        ])

        if (disposed) {
          stops.forEach((stop) => stop())
        } else {
          unlisteners = stops
        }
      } catch (error) {
        if (!disposed) setMicError(errorMessage(error))
      }
    }

    void subscribe()

    return () => {
      disposed = true
      unlisteners.forEach((stop) => stop())
    }
  }, [toggleShortcutCapture, stopCapture])

  const isListening = micActive
  const isSpeaking = isListening && micLevel > 0.01
  const isProcessing = micStarting || ['connecting', 'finalizing', 'inserting'].includes(transcriptionStatus)
  const statusText = transcriptionStatus === 'connecting'
    ? 'Connecting'
    : transcriptionStatus === 'finalizing' || transcriptionStatus === 'inserting'
      ? 'Finishing up'
      : micStarting
        ? 'Getting ready'
        : isListening
          ? 'Listening'
          : 'Ready'

  const transcriptStatusText = transcriptionStatus === 'inserting'
    ? 'Adding text'
    : transcriptionStatus === 'finalizing'
      ? 'Finishing'
      : transcriptionStatus === 'completed'
        ? textInsertionResult?.status === 'inserted'
          ? 'Added'
          : textInsertionResult?.status === 'copied'
            ? 'Copied'
            : textInsertionResult?.status === 'error'
              ? 'Check result'
              : 'Ready'
        : transcriptionStatus === 'error' || transcriptionStatus === 'disconnected'
          ? 'Needs attention'
          : isSpeaking
            ? 'Speaking'
            : isListening
              ? 'Listening'
              : 'Ready'

  const waveformHeights = Array.from({ length: 34 }, (_, index) => {
    const variation = 0.35 + Math.abs(Math.sin(index * 1.73)) * 0.65
    const height = isListening
      ? 4 + micLevel * 128 * variation
      : 4 + Math.abs(Math.sin(index * 0.55)) * 3

    return Math.min(38, height)
  })

  const audioReactiveStyle = {
    '--ring-scale-one': isListening ? 1 + Math.min(1, micLevel * 2.8) * 0.58 : 1,
    '--ring-scale-two': isListening ? 1 + Math.min(1, micLevel * 2.8) * 0.36 : 1,
    '--ring-scale-three': isListening ? 1 + Math.min(1, micLevel * 2.8) * 0.23 : 1,
    '--orb-scale': isListening ? 1 + Math.min(1, micLevel * 2.8) * 0.055 : 1,
  } as CSSProperties

  return (
    <div className="app-shell" data-theme={themeMode}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <svg viewBox="0 0 28 28" width="23" height="23" fill="none">
              <path
                d="M4 14h3l2-6 4 13 4-16 3 9h4"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span>vox</span>
        </div>

        <div className="sidebar-label">WORKSPACE</div>

        <button
          className={`nav-item ${currentView === 'dictation' ? 'active' : ''}`}
          type="button"
          onClick={() => setCurrentView('dictation')}
          aria-current={currentView === 'dictation' ? 'page' : undefined}
        >
          <span className="nav-symbol"><DictationIcon /></span>
          <span>Dictation</span>
          <span className="nav-indicator" />
        </button>

        <button
          className={`nav-item ${currentView === 'settings' ? 'active' : ''}`}
          type="button"
          onClick={() => setCurrentView('settings')}
          aria-current={currentView === 'settings' ? 'page' : undefined}
        >
          <span className="nav-symbol"><SettingsIcon /></span>
          <span>Settings</span>
          <span className="nav-indicator" />
        </button>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-title">{currentView === 'settings' ? 'Settings' : 'Dictation'}</div>
          {currentView === 'dictation' && (
            <div className="topbar-shortcut" aria-label="Keyboard shortcut Control Shift Space">
              <kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>Space</kbd>
            </div>
          )}
        </header>

        <div className="workspace">
          {currentView === 'settings' ? (
            <>
              <section className="page-intro">
                <div className="eyebrow"><span className="eyebrow-line" />PREFERENCES</div>
                <h1>Make Vox <span>yours.</span></h1>
                <p>Choose how Vox looks and connect your transcription key.</p>
              </section>

              <section className="settings-card appearance-card">
                <div className="settings-card-heading">
                  <div>
                    <h2>Appearance</h2>
                    <p>Choose a theme for Vox.</p>
                  </div>
                </div>
                <div className="theme-options" role="group" aria-label="Appearance">
                  {(['system', 'light', 'dark'] as ThemeMode[]).map((theme) => (
                    <button
                      key={theme}
                      className={`theme-option ${themeMode === theme ? 'selected' : ''}`}
                      type="button"
                      aria-pressed={themeMode === theme}
                      onClick={() => setThemeMode(theme)}
                    >
                      <ThemeIcon theme={theme} />
                      <span>{theme[0].toUpperCase() + theme.slice(1)}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="settings-card key-card">
                <div className="transcript-header">
                  <div>
                    <h2>OpenAI API key</h2>
                    <p>Vox uses your key for cloud transcription.</p>
                  </div>
                  <span className={`key-status ${apiKeyConfigured ? 'configured' : ''}`}>
                    {apiKeyConfigured === null
                      ? 'Checking'
                      : apiKeyConfigured
                        ? 'Saved'
                        : 'Not set'}
                  </span>
                </div>

                <div className="settings-card-body">
                  <div className="key-intro">
                    <span className={`key-indicator ${apiKeyConfigured ? 'configured' : ''}`} />
                    <p>
                      {apiKeyConfigured
                        ? 'Your key is saved securely on this device.'
                        : 'Add your API key to start dictating.'}
                    </p>
                  </div>

                  <form onSubmit={(event) => void saveApiKey(event)} className="key-form">
                    <label htmlFor="openai-api-key">API key</label>
                    <div className="key-input-row">
                      <input
                        id="openai-api-key"
                        name="openai-api-key"
                        type={showApiKey ? 'text' : 'password'}
                        value={apiKeyInput}
                        onChange={(event) => setApiKeyInput(event.target.value)}
                        placeholder={apiKeyConfigured ? 'Enter a new key to replace the saved one' : 'Paste your OpenAI API key'}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        disabled={isSavingApiKey || isRemovingApiKey}
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((visible) => !visible)}
                        disabled={isSavingApiKey || isRemovingApiKey}
                        className="secondary-button"
                      >
                        {showApiKey ? 'Hide' : 'Show'}
                      </button>
                    </div>

                    <div className="key-actions">
                      <button
                        className="primary-button"
                        type="submit"
                        disabled={isSavingApiKey || isRemovingApiKey || !apiKeyInput.trim()}
                      >
                        {isSavingApiKey ? 'Saving securely…' : apiKeyConfigured ? 'Replace API key' : 'Save API key'}
                      </button>

                      {apiKeyConfigured && (
                        <button
                          className="secondary-button danger-button"
                          type="button"
                          onClick={() => void removeApiKey()}
                          disabled={isSavingApiKey || isRemovingApiKey}
                        >
                          {isRemovingApiKey ? 'Removing…' : 'Remove saved key'}
                        </button>
                      )}
                    </div>
                  </form>

                  {apiKeyError && (
                    <div className="error-banner" role="alert">
                      <span>!</span>
                      {apiKeyError}
                    </div>
                  )}

                  {apiKeyNotice && (
                    <div className="notice-banner" role="status">
                      {apiKeyNotice}
                    </div>
                  )}

                  <div className="privacy-detail">
                    <strong>Cloud processing</strong>
                    <p>
                      The key is stored using Windows Credential Manager. Vox does not
                      include a shared API key. Dictation audio is sent to OpenAI and
                      usage is billed by OpenAI. Create a key at{' '}
                      <code>platform.openai.com/api-keys</code>.
                    </p>
                  </div>
                </div>
              </section>

              <section className="settings-card sound-card">
                <div className="settings-card-heading">
                  <div>
                    <h2>Sound cues</h2>
                    <p>Play a quiet cue when dictation starts and stops.</p>
                  </div>
                </div>
                <label className="switch-row">
                  <input
                    type="checkbox"
                    checked={dictationSoundsEnabled}
                    onChange={(event) => setDictationSoundsEnabled(event.target.checked)}
                  />
                  <span>Play start and stop sounds</span>
                </label>
              </section>
            </>
          ) : (
            <>
              <section className="page-intro dictation-intro">
                <div className="eyebrow"><span className="eyebrow-line" />VOICE DICTATION</div>
                <h1>Speak your mind.<br /><span>Keep your flow.</span></h1>
                <p>Say what you need. Vox turns it into text wherever you are working.</p>
              </section>

              <section className={`studio-card ${isListening ? 'is-listening' : ''} ${isSpeaking ? 'is-speaking' : ''}`} style={audioReactiveStyle}>
                <div className="studio-topline" aria-live="polite">
                  <span className={`studio-state-dot ${isListening || isProcessing ? 'active' : ''}`} />
                  <span>{statusText}</span>
                </div>

                <div className={`voice-scene ${isProcessing ? 'connecting' : ''} ${isListening ? 'listening' : ''}`}>
                  <div className="voice-rings" aria-hidden="true"><span /><span /><span /></div>
                  <button
                    className={`mic-orb ${isListening ? 'active' : ''}`}
                    type="button"
                    onClick={handleMicrophoneClick}
                    disabled={micStarting || captureSource === 'shortcut'}
                    aria-label={isListening ? 'Stop dictation' : 'Start dictation'}
                    title={isListening ? 'Stop dictation' : 'Start dictation'}
                  >
                    {isListening ? <span className="stop-symbol" /> : <MicrophoneIcon size={29} />}
                  </button>
                </div>

                <div className={`voice-waveform ${isListening ? 'listening' : ''} ${isSpeaking ? 'speaking' : ''}`} role="img" aria-label={isSpeaking ? 'Voice level animation' : 'Voice visualizer'}>
                  {waveformHeights.map((height, index) => (
                    <span key={index} style={{ height: `${height}px`, animationDelay: `${index * -13}ms` } as CSSProperties} />
                  ))}
                </div>

                <h2>
                  {micStarting
                    ? 'Getting things ready'
                    : isListening
                      ? 'Vox is listening'
                      : 'Ready when you are'}
                </h2>
                <p className="studio-description">
                  {captureSource === 'shortcut'
                    ? 'Press the shortcut again when you are ready to finish.'
                    : isListening
                      ? 'Speak naturally. Your words will appear below as you talk.'
                      : 'Tap the microphone to begin dictating.'}
                </p>

                {!isListening && !micStarting && apiKeyConfigured === false && (
                  <button className="quiet-action" type="button" onClick={() => setCurrentView('settings')}>
                    Add your OpenAI API key
                  </button>
                )}

                <div className="shortcut-hint">
                  <span>{isListening ? 'PRESS AGAIN TO FINISH' : 'TOGGLE SHORTCUT'}</span>
                  <div className="shortcut-keys" aria-label="Control plus Shift plus Space">
                    <kbd>Ctrl</kbd><b>+</b><kbd>Shift</kbd><b>+</b><kbd>Space</kbd>
                  </div>
                </div>
              </section>

          {captureSummary && (captureSummary.transcriptionError || captureSummary.truncated || captureSummary.droppedFrames > 0) && (
            <section className="audio-recovery" role="status">
              <div>
                <strong>That recording may be incomplete.</strong>
                <p>{captureSummary.transcriptionError
                  ? 'Vox could not finish this transcription. Export the audio if you would like to try again.'
                  : 'Some audio may be missing. Check your microphone and try another dictation.'}</p>
                {exportedWavPath && <small>Audio exported to {exportedWavPath}</small>}
                {wavExportError && <small className="recovery-error">{wavExportError}</small>}
              </div>
              <button className="secondary-button" type="button" onClick={() => void exportLastCaptureWav()} disabled={isExportingWav}>
                {isExportingWav ? 'Exporting...' : 'Export audio'}
              </button>
            </section>
          )}
          <section className="transcript-card">
            <div className="transcript-header">
              <div>
                <h2>Live transcript</h2>
                <p>Your words appear here as you speak.</p>
              </div>
              <span className={`transcript-status ${isListening || isProcessing ? 'active' : ''}`}>{transcriptStatusText}</span>
            </div>

            {transcript || transcriptPartial ? (
              <div className="transcript-content" aria-live="polite" aria-atomic="false">
                <p>
                  {transcript}
                  {transcriptPartial && <span className="transcript-partial">{transcriptPartial}</span>}
                </p>
                {transcriptionStatus === 'finalizing' && <small className="transcript-processing">Finishing your transcript...</small>}
                {transcript.trim() && (
                  <button className="secondary-button copy-button" type="button" onClick={() => void copyTranscriptToClipboard()}>
                    Copy transcript
                  </button>
                )}
              </div>
            ) : (
              <div className="transcript-placeholder">
                <span className="transcript-placeholder-icon">Aa</span>
                <p>Your transcript will show up here.</p>
              </div>
            )}

            {textInsertionResult && (
              <div className={`insertion-notice ${textInsertionResult.status}`} role="status">
                {textInsertionResult.status === 'inserted'
                  ? 'Added to your app.'
                  : textInsertionResult.status === 'copied'
                    ? 'Copied. Paste it wherever you need it.'
                    : textInsertionResult.message}
              </div>
            )}

            {transcriptionError && (
              <div className="error-banner" role="alert">
                <span aria-hidden="true">!</span>
                {transcriptionError}
              </div>
            )}
          </section>

          {micError && !transcriptionError && (
            <div className="error-banner">
              <span>!</span>
              {micError}
            </div>
          )}

          {micWarning && (
            <div className="warning-banner">
              <span>!</span>
              {micWarning}
            </div>
          )}

            </>
          )}
        </div>
      </main>
    </div>
  )
}

function App() {
  let windowLabel = 'main'
  try {
    windowLabel = getCurrentWindow().label
  } catch {
    // During a non-Tauri preview, render the main application.
  }

  return windowLabel === 'dictation-overlay' ? <DictationOverlay /> : <MainApp />
}

export default App
