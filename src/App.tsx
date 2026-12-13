
import { useCallback, useEffect, useRef, useState } from 'react'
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

type CaptureSource = 'manual' | 'shortcut'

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

  const [micActive, setMicActive] = useState(false)
  const [micStarting, setMicStarting] = useState(false)
  const [micDevice, setMicDevice] = useState<AudioDeviceInfo | null>(null)
  const [micError, setMicError] = useState<string | null>(null)
  const [micLevel, setMicLevel] = useState(0)

  const [captureSource, setCaptureSource] = useState<CaptureSource | null>(null)
  const [shortcutHeld, setShortcutHeld] = useState(false)

  const captureSourceRef = useRef<CaptureSource | null>(null)
  const commandQueueRef = useRef<Promise<void>>(Promise.resolve())

  const shortcutActiveRef = useRef(false)
  const shortcutToggleVersionRef = useRef(0)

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

        try {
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
          await invoke('stop_microphone')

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

        <div className="nav-item active">
          <span className="nav-symbol">◉</span>
          <span>Dictation</span>
          <span className="nav-indicator" />
        </div>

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
            WORKSPACE <span>/</span> DICTATION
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
                  ? 'Push-to-talk is active. Release the shortcut to stop.'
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

          <footer className="workspace-footer">
            <span>
              {runtime
                ? `${runtime.appName} ${runtime.appVersion} · ${runtime.platform}`
                : 'Vox desktop · Initial development'}
            </span>
            <span>BUILT FOR THE FLOW OF THOUGHT</span>
          </footer>
        </div>
      </main>
    </div>
  )
}

export default App
