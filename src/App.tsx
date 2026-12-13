
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import './App.css'

type RuntimeInfo = {
  appName: string
  appVersion: string
  platform: string
}

type AudioDeviceInfo = {
  deviceName: string
  sampleRate: number
  channels: number
  sampleFormat: string
}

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
}

type CaptureSource = 'manual' | 'shortcut'
type AppView = 'dictation' | 'settings'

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

function App() {
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null)
  const [bridgeError, setBridgeError] = useState<string | null>(null)
  const [captureSummary, setCaptureSummary] =
    useState<AudioCaptureSummary | null>(null)
  const [micActive, setMicActive] = useState(false)
  const [micStarting, setMicStarting] = useState(false)
  const [micDevice, setMicDevice] = useState<AudioDeviceInfo | null>(null)
  const [micError, setMicError] = useState<string | null>(null)
  const [micLevel, setMicLevel] = useState(0)

  const [captureSource, setCaptureSource] = useState<CaptureSource | null>(null)
  const [shortcutHeld, setShortcutHeld] = useState(false)

  const captureSourceRef = useRef<CaptureSource | null>(null)
  const commandQueueRef = useRef<Promise<void>>(Promise.resolve())
  const [micWarning, setMicWarning] = useState<string | null>(null)
  const [audioXrunCount, setAudioXrunCount] = useState(0)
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

        setMicStarting(true)
        setMicError(null)
        setMicWarning(null)
        setAudioXrunCount(0)
        setExportedWavPath(null)
        setWavExportError(null)
        try {
          setCaptureSummary(null)
          const device = await invoke<AudioDeviceInfo>('start_microphone')

          captureSourceRef.current = source
          setCaptureSource(source)
          setMicDevice(device)
          setMicActive(true)
        } catch (error) {
          setMicError(errorMessage(error))
          setMicLevel(0)
        } finally {
          setMicStarting(false)
        }
      })
    },
    [enqueueCaptureCommand],
  )

  const stopCapture = useCallback(
    (expectedSource?: CaptureSource) => {
      enqueueCaptureCommand(async () => {
        const activeSource = captureSourceRef.current

        if (activeSource === null) return
        if (expectedSource && activeSource !== expectedSource) return

        setMicStarting(true)

        try {
          const summary = await invoke<AudioCaptureSummary>(
            'stop_microphone',
          )

          setCaptureSummary(summary)

          captureSourceRef.current = null
          setCaptureSource(null)
          setMicActive(false)
          setMicDevice(null)
          setMicLevel(0)
        } catch (error) {
          setMicError(errorMessage(error))
        } finally {
          setMicStarting(false)
        }
      })
    },
    [enqueueCaptureCommand],
  )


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
    setShortcutHeld(shouldStart)

    const version = ++shortcutToggleVersionRef.current

    if (shouldStart) {
      startCapture('shortcut')

      // Reconcile the shortcut UI if microphone startup failed.
      void commandQueueRef.current.then(() => {
        if (shortcutToggleVersionRef.current !== version) return

        if (captureSourceRef.current !== 'shortcut') {
          shortcutActiveRef.current = false
          setShortcutHeld(false)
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

  // Read information from the native desktop runtime.
  useEffect(() => {
    let cancelled = false

    invoke<RuntimeInfo>('get_runtime_info')
      .then((info) => {
        if (!cancelled) setRuntime(info)
      })
      .catch((error: unknown) => {
        if (!cancelled) setBridgeError(errorMessage(error))
      })

    return () => {
      cancelled = true
    }
  }, [])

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

            setAudioXrunCount((count) => count + 1)
            setMicWarning(
              'Windows audio driver reported a buffer xrun. A brief audio glitch may have occurred.'
            )
          }),

          listen<string>('audio-realtime-warning', (event) => {
            if (disposed) return

            setMicWarning(
              `Windows did not grant higher-priority audio scheduling: ${event.payload}`
            )
          }),
        ])

        if (disposed) {
          stops.forEach((stop) => stop())
        } else {
          unlisteners = stops
        }
      } catch (error) {
        if (!disposed) setBridgeError(errorMessage(error))
      }
    }

    void subscribe()

    return () => {
      disposed = true
      unlisteners.forEach((stop) => stop())
    }
  }, [toggleShortcutCapture])

  const levelPercent = Math.min(100, Math.round(micLevel * 500))
  const isListening = micActive
  const statusText = micStarting
    ? 'Preparing microphone'
    : isListening
      ? 'Listening'
      : 'Ready'

  const waveformHeights = Array.from({ length: 36 }, (_, index) => {
    const variation = 0.35 + Math.abs(Math.sin(index * 1.73)) * 0.65
    const height = isListening
      ? 5 + levelPercent * 0.24 * variation
      : 5 + Math.abs(Math.sin(index * 0.55)) * 5

    return Math.min(34, height)
  })

  return (
    <div className="app-shell">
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
          style={{
            width: '100%',
            border: 0,
            appearance: 'none',
            color: 'inherit',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'center',
            font: 'inherit',
            cursor: 'pointer',
          }}
        >
          <span className="nav-symbol">◉</span>
          <span>Dictation</span>
          <span className="nav-indicator" />
        </button>

        <button
          className={`nav-item ${currentView === 'settings' ? 'active' : ''}`}
          type="button"
          onClick={() => setCurrentView('settings')}
          aria-current={currentView === 'settings' ? 'page' : undefined}
          style={{
            width: '100%',
            border: 0,
            appearance: 'none',
            color: 'inherit',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'center',
            font: 'inherit',
            cursor: 'pointer',
          }}
        >
          <span className="nav-symbol" aria-hidden="true">⚙</span>
          <span>Settings</span>
          <span className="nav-indicator" />
        </button>

        <div className="sidebar-bottom">
          <div className="privacy-card">
            <div className="privacy-icon">⌑</div>
            <div>
              <strong>Local capture</strong>
              <p>Audio is not being uploaded.</p>
            </div>
          </div>

          <div className="sidebar-runtime">
            <span className={`status-dot ${runtime ? 'online' : 'offline'}`} />
            <div>
              <strong>Native engine</strong>
              <small>{runtime ? 'Connected' : 'Unavailable'}</small>
            </div>
          </div>

          <div className="sidebar-version">VOX DESKTOP · {runtime?.appVersion ?? '0.1.0'}</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            WORKSPACE <span>/</span> {currentView === 'settings' ? 'SETTINGS' : 'DICTATION'}
          </div>

          <div className="topbar-right">
            <div className="connection-status">
              <span className={`status-dot ${runtime ? 'online' : 'offline'}`} />
              {runtime ? 'DESKTOP CONNECTED' : 'CONNECTING'}
            </div>
            <div className="avatar">V</div>
          </div>
        </header>

        <div className="workspace">
          {currentView === 'settings' ? (
            <>
              <section className="page-intro">
                <div className="eyebrow">
                  <span className="eyebrow-line" />
                  VOX CONFIGURATION
                </div>

                <h1>
                  Your account.
                  <br />
                  <span>Your credentials.</span>
                </h1>

                <p>
                  Connect your OpenAI account to enable speech transcription.
                  Your API key is stored locally on this Windows device.
                </p>
              </section>

              <section className="transcript-card" style={{ maxWidth: 760 }}>
                <div className="transcript-header">
                  <div>
                    <span className="panel-label">TRANSCRIPTION PROVIDER</span>
                    <h3>OpenAI API key</h3>
                  </div>
                  <span className="coming-soon">
                    {apiKeyConfigured === null
                      ? 'CHECKING'
                      : apiKeyConfigured
                        ? 'KEY CONFIGURED'
                        : 'SETUP REQUIRED'}
                  </span>
                </div>

                <div style={{ display: 'grid', gap: 18 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 12,
                      padding: 14,
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.035)',
                      border: '1px solid rgba(255,255,255,0.08)',
                    }}
                  >
                    <span
                      className={`status-dot ${apiKeyConfigured ? 'online' : 'offline'}`}
                      style={{ marginTop: 5, flexShrink: 0 }}
                    />
                    <div>
                      <strong style={{ display: 'block', marginBottom: 4 }}>
                        {apiKeyConfigured === null
                          ? 'Checking credential storage'
                          : apiKeyConfigured
                            ? 'OpenAI API key is saved'
                            : 'No API key saved'}
                      </strong>
                      <span style={{ color: 'var(--muted-text, #9b9aaa)', fontSize: 13, lineHeight: 1.5 }}>
                        {apiKeyConfigured
                          ? 'Vox has a credential stored and can use it when the transcription connection is implemented.'
                          : 'Add your API key below. Vox will not ask you to enter it again after it has been saved.'}
                      </span>
                    </div>
                  </div>

                  <form onSubmit={(event) => void saveApiKey(event)} style={{ display: 'grid', gap: 10 }}>
                    <label htmlFor="openai-api-key" style={{ fontSize: 13, fontWeight: 600 }}>
                      Secret API key
                    </label>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'stretch' }}>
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
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: '13px 14px',
                          borderRadius: 10,
                          border: '1px solid rgba(255,255,255,0.14)',
                          background: 'rgba(10,10,18,0.55)',
                          color: 'inherit',
                          font: 'inherit',
                          outlineOffset: 2,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowApiKey((visible) => !visible)}
                        disabled={isSavingApiKey || isRemovingApiKey}
                        className="export-wav-button"
                        style={{ minWidth: 76 }}
                      >
                        {showApiKey ? 'Hide' : 'Show'}
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4 }}>
                      <button
                        className="primary-button"
                        type="submit"
                        disabled={isSavingApiKey || isRemovingApiKey || !apiKeyInput.trim()}
                      >
                        {isSavingApiKey ? 'Saving securely…' : apiKeyConfigured ? 'Replace API key' : 'Save API key'}
                      </button>

                      {apiKeyConfigured && (
                        <button
                          className="export-wav-button"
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
                    <div className="summary-footer" role="status">
                      <span className="status-dot online" />
                      {apiKeyNotice}
                    </div>
                  )}

                  <div
                    style={{
                      paddingTop: 14,
                      borderTop: '1px solid rgba(255,255,255,0.08)',
                      color: 'var(--muted-text, #9b9aaa)',
                      fontSize: 12,
                      lineHeight: 1.65,
                    }}
                  >
                    <strong style={{ color: 'inherit' }}>Storage and privacy</strong>
                    <p style={{ margin: '6px 0 0' }}>
                      The key is stored using Windows Credential Manager. Vox does not
                      display or retrieve the saved secret in the interface, and it is
                      not stored in localStorage or a project file. The native Rust
                      process will use it to authenticate directly with OpenAI when
                      transcription is connected. Never commit an API key to GitHub.
                    </p>
                  </div>
                </div>
              </section>

              <footer className="workspace-footer">
                <span>
                  {runtime
                    ? `${runtime.appName} ${runtime.appVersion} · ${runtime.platform}`
                    : 'Vox desktop · Initial development'}
                </span>
                <span>BUILT FOR THE FLOW OF THOUGHT</span>
              </footer>
            </>
          ) : (
            <>
              <section className="page-intro">
            <div className="eyebrow">
              <span className="eyebrow-line" />
              YOUR VOICE WORKSPACE
            </div>

            <h1>
              Speak naturally.
              <br />
              <span>Write anywhere.</span>
            </h1>

            <p>
              Capture your thoughts without interrupting your workflow.
              Your voice deserves a faster path to text.
            </p>
          </section>

          <section className={`studio-card ${isListening ? 'is-listening' : ''}`}>
            <div className="studio-main">
              <div className="capture-overline">
                <span className={`live-dot ${isListening ? 'active' : ''}`} />
                VOICE CAPTURE
                <span className="capture-state">{statusText.toUpperCase()}</span>
              </div>

              <button
                className={`mic-orb ${isListening ? 'active' : ''}`}
                type="button"
                onClick={handleMicrophoneClick}
                disabled={micStarting || captureSource === 'shortcut'}
                aria-label={isListening ? 'Stop microphone' : 'Start microphone'}
                title={isListening ? 'Stop microphone' : 'Start microphone'}
              >
                <MicrophoneIcon size={31} />
              </button>

              <h2>
                {micStarting
                  ? 'Getting things ready.'
                  : isListening
                    ? 'Vox is listening.'
                    : 'Ready when you are.'}
              </h2>

              <p className="studio-description">
                {captureSource === 'shortcut'
                  ? 'Dictation is active. Press the shortcut again to stop.'
                  : isListening
                    ? 'Speak naturally. Press the shortcut again when you are done.'
                    : 'Start a microphone test or tap your shortcut to begin.'}
              </p>

              <button
                className={`primary-button ${isListening ? 'stop-button' : ''}`}
                type="button"
                onClick={handleMicrophoneClick}
                disabled={micStarting || captureSource === 'shortcut'}
              >
                <span className="button-icon">
                  {isListening ? '■' : <MicrophoneIcon size={16} />}
                </span>
                {micStarting
                  ? 'Please wait...'
                  : isListening
                    ? 'Stop microphone'
                    : 'Test microphone'}
              </button>

              <div className="shortcut-hint">
                <span>TOGGLE</span>                <div className="shortcut-keys">
                  <kbd>Ctrl</kbd>
                  <b>+</b>
                  <kbd>Shift</kbd>
                  <b>+</b>
                  <kbd>Space</kbd>
                </div>
              </div>

              {shortcutHeld && (
                <div className="shortcut-active">
                  <span className="live-dot active" />
                  DICTATION ACTIVE · PRESS AGAIN TO STOP
                </div>
              )}
            </div>

            <aside className="input-panel">
              <div className="panel-heading">
                <div>
                  <span className="panel-label">INPUT MONITOR</span>
                  <strong>{isListening ? 'Live audio signal' : 'Audio signal'}</strong>
                </div>
                <span className={`monitor-status ${isListening ? 'active' : ''}`}>
                  {isListening ? 'LIVE' : 'IDLE'}
                </span>
              </div>

              <div className={`waveform ${isListening ? 'animated' : ''}`}>
                {waveformHeights.map((height, index) => (
                  <span
                    key={index}
                    style={{ height: `${height}px` }}
                  />
                ))}
              </div>

              <div className="level-label">
                <span>INPUT LEVEL</span>
                <strong>{isListening ? `${levelPercent}%` : '—'}</strong>
              </div>

              <div className="level-track">
                <div
                  className="level-fill"
                  style={{ width: `${isListening ? levelPercent : 0}%` }}
                />
              </div>

              <div className="device-divider" />

              <div className="device-heading">MICROPHONE DEVICE</div>

              {micDevice ? (
                <div className="device-info">
                  <div className="device-icon">
                    <MicrophoneIcon size={17} />
                  </div>
                  <div className="device-details">
                    <strong>{micDevice.deviceName}</strong>
                    <span>
                      {micDevice.sampleRate.toLocaleString()} Hz
                      {' · '}
                      {micDevice.channels} channel(s)
                    </span>
                  </div>
                  <span className="device-check">✓</span>
                </div>
              ) : (
                <div className="device-empty">
                  <div className="device-icon">
                    <MicrophoneIcon size={17} />
                  </div>
                  <div className="device-details">
                    <strong>Default microphone</strong>
                    <span>Not currently in use</span>
                  </div>
                </div>
              )}

              <div className="privacy-note">
                <span>◆</span>
                Local audio-level monitoring only
              </div>
            </aside>
          </section>
          {captureSummary && (
            <section className="capture-summary-card">
              <div className="summary-header">
                <div>
                  <span className="panel-label">CAPTURE ANALYSIS</span>
                  <h3>Recording processed</h3>
                </div>

                <div className="summary-actions">
                  <button
                    className="export-wav-button"
                    type="button"
                    onClick={() => void exportLastCaptureWav()}
                    disabled={isExportingWav}
                  >
                    {isExportingWav ? 'Exporting...' : '↓ Export WAV'}
                  </button>

                  <span className="summary-success">
                    PROCESSING COMPLETE
                  </span>
                </div>
              </div>

              {exportedWavPath && (
                <div className="export-result">
                  WAV exported successfully:
                  <code>{exportedWavPath}</code>
                </div>
              )}

              {wavExportError && (
                <div className="summary-warning">
                  WAV export failed: {wavExportError}
                </div>
              )}

              <div className="summary-grid">
                <div className="summary-metric">
                  <span>DURATION</span>
                  <strong>
                    {(captureSummary.durationMs / 1000).toFixed(2)}s
                  </strong>
                </div>

                <div className="summary-metric">
                  <span>INPUT FORMAT</span>
                  <strong>
                    {(captureSummary.inputSampleRate / 1000).toFixed(1)} kHz
                    · {captureSummary.inputChannels} ch
                  </strong>
                </div>

                <div className="summary-metric">
                  <span>OUTPUT FORMAT</span>
                  <strong>24 kHz · Mono · PCM16</strong>
                </div>

                <div className="summary-metric">
                  <span>OUTPUT SAMPLES</span>
                  <strong>
                    {captureSummary.outputSampleCount.toLocaleString()}
                  </strong>
                </div>

                <div className="summary-metric">
                  <span>PAYLOAD SIZE</span>
                  <strong>
                    {(captureSummary.pcmBytes / 1024).toFixed(2)} KB
                  </strong>
                </div>

                <div className="summary-metric">
                  <span>DROPPED FRAMES</span>
                  <strong className={captureSummary.droppedFrames > 0 ? 'metric-warning' : ''}>
                    {captureSummary.droppedFrames.toLocaleString()}
                  </strong>
                </div>
              </div>

              {(captureSummary.truncated || captureSummary.droppedFrames > 0) && (
                <div className="summary-warning">
                  Audio capture was incomplete. Check the dropped frames and
                  recording limit before using this recording for transcription.
                </div>
              )}

              {!captureSummary.truncated && captureSummary.droppedFrames === 0 && (
                <div className="summary-footer">
                  <span className="status-dot online" />
                  No buffer overflow detected.
                </div>
              )}
            </section>
          )}
          <section className="transcript-card">
            <div className="transcript-header">
              <div>
                <span className="panel-label">OUTPUT</span>
                <h3>Transcript</h3>
              </div>
              <span className="coming-soon">TRANSCRIPTION NOT CONNECTED</span>
            </div>

            <div className="transcript-empty">
              <div className="transcript-icon">Aa</div>
              <div>
                <strong>Your words will appear here.</strong>
                <p>
                  Speech transcription is the next milestone.
                  For now, Vox is testing native microphone capture.
                </p>
              </div>
            </div>
          </section>

          {(micError || bridgeError) && (
            <div className="error-banner">
              <span>!</span>
              {micError || bridgeError}
            </div>
          )}

          {micWarning && (
            <div className="warning-banner">
              <span>!</span>
              {micWarning} ({audioXrunCount})
            </div>
          )}

              <footer className="workspace-footer">
                <span>
                  {runtime
                    ? `${runtime.appName} ${runtime.appVersion} · ${runtime.platform}`
                    : 'Vox desktop · Initial development'}
                </span>
                <span>BUILT FOR THE FLOW OF THOUGHT</span>
              </footer>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

export default App
