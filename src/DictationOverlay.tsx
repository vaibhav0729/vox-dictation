import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Grip, Square, X } from 'lucide-react'
import voxLogo from './assets/vox-logo.png'
import './DictationOverlay.css'

type OverlayMode =
  | 'connecting'
  | 'listening'
  | 'transcribing'
  | 'formatting'
  | 'inserting'
  | 'inserted'
  | 'copied'
  | 'cancelled'
  | 'error'

type AudioLevelEvent = {
  rms: number
  peak: number
}

type TranscriptionDeltaEvent = {
  delta: string
}

type TranscriptionCompletedEvent = {
  transcript: string
}

type TextInsertionResult = {
  status: 'inserted' | 'copied' | 'error'
  message: string
}

type ContextMode = 'general' | 'email' | 'developer' | 'prompt' | 'notes'
type ContextModeEvent = { sessionId: string; mode: ContextMode; confidence: number }

const CONTEXT_MODE_LABELS: Record<ContextMode, string> = {
  general: 'General', email: 'Email', developer: 'Developer', prompt: 'Prompt', notes: 'Notes',
}

const MODE_LABELS: Record<OverlayMode, string> = {
  connecting: 'Connecting',
  listening: 'Listening',
  transcribing: 'Transcribing',
  formatting: 'Polishing text',
  inserting: 'Adding text',
  inserted: 'Added',
  copied: 'Copied',
  cancelled: 'Discarded',
  error: 'Needs attention',
}

function shortMessage(mode: OverlayMode): string {
  switch (mode) {
    case 'connecting':
      return 'Getting ready to dictate'
    case 'listening':
      return 'Speak naturally. Vox is listening.'
    case 'transcribing':
      return 'Finishing your transcript'
    case 'formatting':
      return 'Adding punctuation and formatting clear lists'
    case 'inserting':
      return 'Adding text to your active app'
    case 'inserted':
      return 'Text added to your app'
    case 'copied':
      return 'Transcript copied to the clipboard'
    case 'cancelled':
      return 'Dictation discarded'
    case 'error':
      return 'Check the Vox window for details'
  }
}

export default function DictationOverlay() {
  const [mode, setMode] = useState<OverlayMode>('connecting')
  const [level, setLevel] = useState(0)
  const [transcript, setTranscript] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [contextMode, setContextMode] = useState<ContextMode>(() => {
    try {
      const saved = localStorage.getItem('vox.defaultContextMode')
      return saved === 'email' || saved === 'developer' || saved === 'prompt' || saved === 'notes' ? saved : 'general'
    } catch { return 'general' }
  })
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startedAtRef = useRef<number | null>(null)
  const positionSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const manualModeOverrideRef = useRef(false)
  const contextSessionIdRef = useRef<string | null>(null)
  const appWindow = getCurrentWindow()

  useEffect(() => {
    document.documentElement.classList.add('vox-overlay-active')
    document.body.classList.add('vox-overlay-active')
    let theme = 'system'
    try { theme = localStorage.getItem('vox.theme') ?? 'system' } catch { /* use system theme */ }
    document.documentElement.dataset.theme = theme

    let disposed = false
    let unlisteners: Array<() => void> = []
    const syncTheme = () => {
      try { document.documentElement.dataset.theme = localStorage.getItem('vox.theme') ?? 'system' } catch { /* keep current theme */ }
    }
    window.addEventListener('storage', syncTheme)
    let unlistenMoved: (() => void) | undefined
    let movedListenerCancelled = false
    void appWindow.onMoved(({ payload }) => {
      if (positionSaveTimerRef.current !== null) clearTimeout(positionSaveTimerRef.current)
      positionSaveTimerRef.current = setTimeout(() => {
        void invoke('save_dictation_overlay_position', { x: payload.x, y: payload.y }).catch(() => undefined)
      }, 350)
    }).then((stop) => {
      if (movedListenerCancelled) stop()
      else unlistenMoved = stop
    }).catch(() => undefined)

    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current)
        hideTimerRef.current = null
      }
    }

    const hideAfter = (delayMs: number) => {
      clearHideTimer()
      hideTimerRef.current = setTimeout(() => {
        void invoke('hide_dictation_overlay').catch(() => undefined)
      }, delayMs)
    }

    const transition = (next: OverlayMode) => {
      setMode(next)
      if (next === 'inserted') hideAfter(1600)
      else if (next === 'copied') hideAfter(2600)
      else if (next === 'cancelled') hideAfter(600)
      else if (next === 'error') hideAfter(3200)
      else clearHideTimer()
    }

    async function subscribe() {
      try {
        const stops = await Promise.all([
          listen<string>('dictation-overlay-state', (event) => {
            if (disposed) return
            try { document.documentElement.dataset.theme = localStorage.getItem('vox.theme') ?? 'system' } catch { /* keep current theme */ }
            if (event.payload === 'connecting') {
              manualModeOverrideRef.current = false
              startedAtRef.current = null
              setElapsedSeconds(0)
              setTranscript('')
              try {
                const saved = localStorage.getItem('vox.defaultContextMode')
                setContextMode(saved === 'email' || saved === 'developer' || saved === 'prompt' || saved === 'notes' ? saved : 'general')
              } catch { setContextMode('general') }
              setLevel(0)
              transition('connecting')
            } else if (event.payload === 'listening') {
              startedAtRef.current = Date.now()
              setElapsedSeconds(0)
              transition('listening')
            } else if (event.payload === 'transcribing') {
              transition('transcribing')
            } else if (event.payload === 'error') {
              transition('error')
            }
          }),
          listen<ContextModeEvent>('context-mode-detected', (event) => {
            if (disposed || manualModeOverrideRef.current || event.payload.sessionId !== contextSessionIdRef.current) return
            setContextMode(event.payload.mode)
          }),
          listen<string>('dictation-context-session', (event) => {
            if (disposed) return
            contextSessionIdRef.current = event.payload
          }),
          listen<AudioLevelEvent>('audio-level', (event) => {
            if (disposed) return
            setLevel(Math.max(0, Math.min(1, event.payload.rms)))
            // Fallback in case the initial state event raced webview startup.
            setMode((current) => {
              if (current === 'connecting') {
                if (startedAtRef.current === null) startedAtRef.current = Date.now()
                return 'listening'
              }
              return current
            })
          }),
          listen<TranscriptionDeltaEvent>('transcription-delta', (event) => {
            if (disposed) return
            setTranscript((current) => (current + event.payload.delta).slice(-220))
          }),
          listen<TranscriptionCompletedEvent>('transcription-completed', (event) => {
            if (disposed) return
            setTranscript(event.payload.transcript.slice(-220))
            transition('inserting')
          }),
          listen<string>('transcription-status', (event) => {
            if (disposed) return
            switch (event.payload) {
              case 'finalizing':
                transition('transcribing')
                break
              case 'inserting':
                transition('inserting')
                break
              case 'formatting':
                transition('formatting')
                break
              case 'error':
              case 'disconnected':
                transition('error')
                break
              case 'cancelled':
                transition('cancelled')
                break
            }
          }),
          listen<TextInsertionResult>('text-insertion-result', (event) => {
            if (disposed) return
            setTranscript((current) => current || event.payload.message)
            if (event.payload.status === 'inserted') transition('inserted')
            else if (event.payload.status === 'copied') transition('copied')
            else transition('error')
          }),
          listen<string>('transcription-error', (event) => {
            if (disposed) return
            setTranscript(event.payload)
            transition('error')
          }),
          listen<string>('microphone-error', (event) => {
            if (disposed) return
            setTranscript(event.payload)
            transition('error')
          }),
        ])

        if (disposed) stops.forEach((stop) => stop())
        else unlisteners = stops
      } catch {
        if (!disposed) transition('error')
      }
    }

    void subscribe()

    return () => {
      disposed = true
      clearHideTimer()
      movedListenerCancelled = true
      if (positionSaveTimerRef.current !== null) clearTimeout(positionSaveTimerRef.current)
      unlistenMoved?.()
      window.removeEventListener('storage', syncTheme)
      unlisteners.forEach((stop) => stop())
      document.documentElement.classList.remove('vox-overlay-active')
      document.body.classList.remove('vox-overlay-active')
    }
  }, [])

  useEffect(() => {
    if (mode !== 'listening' && mode !== 'transcribing' && mode !== 'formatting' && mode !== 'inserting') return

    const timer = setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000))
      }
    }, 250)

    return () => clearInterval(timer)
  }, [mode])

  const audioStrength = mode === 'listening' ? Math.min(1, level * 12) : 0
  const bars = Array.from({ length: 28 }, (_, index) => {
    const modulation = 0.3 + Math.abs(Math.sin(index * 1.37)) * 0.7
    return Math.round(3 + audioStrength * 31 * modulation)
  })

  const elapsed = `${Math.floor(elapsedSeconds / 60)
    .toString()
    .padStart(2, '0')}:${(elapsedSeconds % 60).toString().padStart(2, '0')}`

  return (
    <div className="vox-overlay-root" role="status" aria-live="polite">
      <div className={`vox-overlay-card is-${mode}`}>
        <div className="vox-overlay-header">
          <div className="vox-overlay-brand">
            <img src={voxLogo} alt="Vox" />
            <span>{MODE_LABELS[mode]}</span>
            {(mode === 'listening' || mode === 'transcribing' || mode === 'formatting' || mode === 'inserting') && <time>{elapsed}</time>}
          </div>
          <button className="vox-overlay-drag" type="button" data-tauri-drag-region="true" aria-label="Move dictation overlay" title="Drag to move">
            <Grip size={17} />
          </button>
        </div>
        <div className="vox-overlay-message">{shortMessage(mode)}</div>
        {mode === 'listening' && (
          <label className="vox-overlay-mode">
            <span>Format</span>
            <select value={contextMode} onChange={(event) => {
              const selected = event.target.value as ContextMode
              manualModeOverrideRef.current = true
              setContextMode(selected)
              const sessionId = contextSessionIdRef.current
              if (sessionId) void invoke('set_dictation_context_mode', { sessionId, mode: selected }).catch(() => undefined)
            }} aria-label="Choose formatting mode for this dictation">
              {Object.entries(CONTEXT_MODE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
        <div className={`vox-overlay-waveform ${audioStrength > 0.12 ? 'is-speaking' : ''}`} aria-label={audioStrength > 0.12 ? 'Voice detected' : 'Waiting for speech'} role="img">
          {bars.map((height, index) => <span key={index} style={{ height: `${height}px` }} />)}
        </div>
        {transcript && <div className="vox-overlay-transcript">{transcript}</div>}
        {mode === 'listening' && (
          <div className="vox-overlay-actions">
          <button className="vox-overlay-cancel" type="button" onClick={() => {
            setMode('cancelled')
            void invoke('request_dictation_cancel').catch(() => {
              setMode('listening')
              setTranscript('Could not discard dictation. Press Ctrl + Shift + Space to finish it.')
            })
          }} aria-label="Discard dictation" title="Discard without transcribing">
            <X size={14} /> Discard
          </button>
          <button className="vox-overlay-stop" type="button" onClick={() => {
            void invoke('request_dictation_stop').then(() => setMode('transcribing')).catch(() => {
              setTranscript('Could not stop dictation. Press Ctrl + Shift + Space to finish.')
            })
          }}>
            <Square size={13} fill="currentColor" /> Stop dictation
          </button>
          </div>
        )}
      </div>
    </div>
  )
}
