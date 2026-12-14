import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import './DictationOverlay.css'

type OverlayMode =
  | 'connecting'
  | 'listening'
  | 'transcribing'
  | 'inserting'
  | 'inserted'
  | 'copied'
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

const MODE_LABELS: Record<OverlayMode, string> = {
  connecting: 'CONNECTING',
  listening: 'LISTENING',
  transcribing: 'TRANSCRIBING',
  inserting: 'INSERTING',
  inserted: 'INSERTED',
  copied: 'READY IN VOX',
  error: 'NEEDS ATTENTION',
}

function shortMessage(mode: OverlayMode): string {
  switch (mode) {
    case 'connecting':
      return 'Preparing microphone and transcription…'
    case 'listening':
      return 'Speak naturally · Press Ctrl + Shift + Space to stop'
    case 'transcribing':
      return 'Finishing your transcript…'
    case 'inserting':
      return 'Sending text to your active application…'
    case 'inserted':
      return 'Text sent to the original application'
    case 'copied':
      return 'Transcript is ready in Vox for manual insertion'
    case 'error':
      return 'Check the Vox window for details'
  }
}

export default function DictationOverlay() {
  const [mode, setMode] = useState<OverlayMode>('connecting')
  const [level, setLevel] = useState(0)
  const [transcript, setTranscript] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startedAtRef = useRef<number | null>(null)

  useEffect(() => {
    document.documentElement.classList.add('vox-overlay-active')
    document.body.classList.add('vox-overlay-active')

    let disposed = false
    let unlisteners: Array<() => void> = []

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
      else if (next === 'error') hideAfter(3200)
      else clearHideTimer()
    }

    async function subscribe() {
      try {
        const stops = await Promise.all([
          listen<string>('dictation-overlay-state', (event) => {
            if (disposed) return
            if (event.payload === 'connecting') {
              startedAtRef.current = null
              setElapsedSeconds(0)
              setTranscript('')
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
              case 'error':
              case 'disconnected':
              case 'cancelled':
                transition('error')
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
      unlisteners.forEach((stop) => stop())
      document.documentElement.classList.remove('vox-overlay-active')
      document.body.classList.remove('vox-overlay-active')
    }
  }, [])

  useEffect(() => {
    if (mode !== 'listening' && mode !== 'transcribing' && mode !== 'inserting') return

    const timer = setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000))
      }
    }, 250)

    return () => clearInterval(timer)
  }, [mode])

  const bars = Array.from({ length: 24 }, (_, index) => {
    const modulation = 0.22 + Math.abs(Math.sin(index * 1.37)) * 0.78
    const activeHeight = 5 + level * 24 * modulation
    const idleHeight = 5 + Math.abs(Math.sin(index * 0.62)) * 5
    return Math.round(mode === 'listening' ? activeHeight : idleHeight)
  })

  const elapsed = `${Math.floor(elapsedSeconds / 60)
    .toString()
    .padStart(2, '0')}:${(elapsedSeconds % 60).toString().padStart(2, '0')}`

  return (
    <div className="vox-overlay-root" role="status" aria-live="polite">
      <div className={`vox-overlay-card is-${mode}`}>
        <div className="vox-overlay-leading">
          <span className={`vox-overlay-status-dot is-${mode}`} />
        </div>

        <div className="vox-overlay-content">
          <div className="vox-overlay-topline">
            <strong>VOX</strong>
            <span className="vox-overlay-separator">·</span>
            <span className="vox-overlay-mode">{MODE_LABELS[mode]}</span>
            {(mode === 'listening' || mode === 'transcribing' || mode === 'inserting') && (
              <span className="vox-overlay-timer">{elapsed}</span>
            )}
          </div>
          <div className="vox-overlay-message">{shortMessage(mode)}</div>
          {transcript && (
            <div className="vox-overlay-transcript">
              {transcript}
            </div>
          )}
        </div>

        <div className="vox-overlay-waveform" aria-hidden="true">
          {bars.map((height, index) => (
            <span key={index} style={{ height: `${height}px` }} />
          ))}
        </div>
      </div>
    </div>
  )
}
