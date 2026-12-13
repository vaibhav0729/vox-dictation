
import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import './App.css'

type RuntimeInfo = {
  appName: string
  appVersion: string
  platform: string
}

function App() {
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null)
  const [bridgeError, setBridgeError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    invoke<RuntimeInfo>('get_runtime_info')
      .then((info) => {
        if (!cancelled) setRuntime(info)
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setBridgeError(
            error instanceof Error ? error.message : String(error),
          )
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const bridgeStatus = runtime
    ? 'connected'
    : bridgeError
      ? 'error'
      : 'checking'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">v.</div>
          <span>vox</span>
        </div>

        <div className="sidebar-section-label">WORKSPACE</div>

        <div className="nav-item active">
          <span className="nav-icon">◉</span>
          Dictation
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-runtime">
            <span className={`status-dot ${bridgeStatus}`} />
            <div>
              <strong>Native runtime</strong>
              <small>
                {runtime ? 'Connected' : bridgeError ? 'Unavailable' : 'Connecting'}
              </small>
            </div>
          </div>
          <div className="sidebar-version">VOX DESKTOP · 0.1.0</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            WORKSPACE <span>/</span> DICTATION
          </div>

          <div className={`connection-pill ${bridgeStatus}`}>
            <span className="status-dot" />
            {runtime
              ? 'DESKTOP ENGINE CONNECTED'
              : bridgeError
                ? 'BRIDGE ERROR'
                : 'CONNECTING TO ENGINE'}
          </div>
        </header>

        <section className="workspace">
          <div className="intro">
            <div className="eyebrow">YOUR VOICE WORKSPACE</div>
            <h1>
              Think it.
              <br />
              <span>Say it.</span>
              Write anywhere.
            </h1>
            <p>
              Speak naturally. Vox is being built to turn your voice into
              clear, usable text across your desktop.
            </p>
          </div>

          <section className="capture-card">
            <div className="capture-label">
              <span className="ready-indicator" />
              VOICE INPUT
            </div>

            <div className="microphone-orb">
              <svg
                viewBox="0 0 24 24"
                width="34"
                height="34"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="2" width="6" height="13" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <path d="M12 18v4M9 22h6" />
              </svg>
            </div>

            <h2>Ready when you are.</h2>
            <p className="capture-description">
              Microphone capture is the next implementation milestone.
            </p>

            <button className="capture-button" type="button" disabled>
              <span className="button-dot" />
              Microphone not connected
            </button>

            <div className="shortcut-hint">
              Planned push-to-talk shortcut
              <span className="shortcut-keys">
                <kbd>Ctrl</kbd> <b>+</b> <kbd>Shift</kbd> <b>+</b> <kbd>Space</kbd>
              </span>
            </div>
          </section>

          <section className="systems-section">
            <div className="systems-heading">
              <span>SYSTEM STATUS</span>
              <span>DEVELOPMENT BUILD</span>
            </div>

            <div className="systems-grid">
              <div className="system-card">
                <div className="system-icon native-icon">N</div>
                <div className="system-copy">
                  <small>NATIVE RUNTIME</small>
                  <strong>{runtime ? 'Connected' : bridgeError ? 'Error' : 'Checking'}</strong>
                </div>
                <span className={`system-state ${bridgeStatus}`}>
                  {runtime ? 'ONLINE' : bridgeError ? 'ERROR' : 'WAIT'}
                </span>
              </div>

              <div className="system-card">
                <div className="system-icon audio-icon">♫</div>
                <div className="system-copy">
                  <small>AUDIO INPUT</small>
                  <strong>Not implemented</strong>
                </div>
                <span className="system-state pending">NEXT</span>
              </div>

              <div className="system-card">
                <div className="system-icon transcription-icon">Aa</div>
                <div className="system-copy">
                  <small>TRANSCRIPTION</small>
                  <strong>Not configured</strong>
                </div>
                <span className="system-state pending">NEXT</span>
              </div>
            </div>

            {bridgeError && (
              <p className="bridge-error">
                Native bridge error: {bridgeError}
              </p>
            )}
          </section>

          <footer className="workspace-footer">
            <span>
              {runtime
                ? `${runtime.appName} ${runtime.appVersion} · ${runtime.platform}`
                : 'Vox · Initial development'}
            </span>
            <span>BUILT FOR THE FLOW OF THOUGHT</span>
          </footer>
        </section>
      </main>
    </div>
  )
}

export default App
