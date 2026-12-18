import { AlertCircle, Check, Copy, LoaderCircle, Mic, Square } from 'lucide-react'
import type { AudioCaptureSummary, AudioReactiveStyle, CaptureSource, TextInsertionResult, TranscriptionStatus } from '../types'

type DictationPageProps = {
  isListening: boolean
  isSpeaking: boolean
  isProcessing: boolean
  micStarting: boolean
  statusText: string
  transcriptStatusText: string
  captureSource: CaptureSource | null
  waveformHeights: number[]
  audioReactiveStyle: AudioReactiveStyle
  apiKeyConfigured: boolean | null
  isOnline: boolean
  transcript: string
  rawTranscript: string
  transcriptPartial: string
  transcriptionStatus: TranscriptionStatus
  textInsertionResult: TextInsertionResult | null
  transcriptionError: string | null
  micError: string | null
  micWarning: string | null
  captureSummary: AudioCaptureSummary | null
  isExportingWav: boolean
  exportedWavPath: string | null
  wavExportError: string | null
  onMicrophoneClick: () => void
  onCopyTranscript: () => void
  onCopyRawTranscript: () => void
  onExportAudio: () => void
  onOpenSettings: () => void
}

export default function DictationPage({
  isListening,
  isSpeaking,
  isProcessing,
  micStarting,
  statusText,
  transcriptStatusText,
  captureSource,
  waveformHeights,
  audioReactiveStyle,
  apiKeyConfigured,
  isOnline,
  transcript,
  rawTranscript,
  transcriptPartial,
  transcriptionStatus,
  textInsertionResult,
  transcriptionError,
  micError,
  micWarning,
  captureSummary,
  isExportingWav,
  exportedWavPath,
  wavExportError,
  onMicrophoneClick,
  onCopyTranscript,
  onCopyRawTranscript,
  onExportAudio,
  onOpenSettings,
}: DictationPageProps) {
  const recoveryNeeded = Boolean(captureSummary && (
    captureSummary.transcriptionError || captureSummary.truncated || captureSummary.droppedFrames > 0
  ))

  return (
    <div className="dictation-page">
      <div className="dictation-intro">
        <div>
          <h1>Speak naturally.</h1>
          <p>Dictate into the app you’re already using. Vox takes care of the words.</p>
        </div>
      </div>

      <section className={`studio-card ${isListening ? 'is-listening' : ''} ${isSpeaking ? 'is-speaking' : ''}`} style={audioReactiveStyle}>
        <div className="studio-topline" aria-live="polite">
          <span className={`studio-state-dot ${isListening || isProcessing ? 'active' : ''}`} />
          <span>{!isOnline && !isListening ? 'Offline' : statusText}</span>
        </div>

        <div className="studio-center">
          <button
            className={`mic-orb ${isListening ? 'active' : ''}`}
            type="button"
            onClick={onMicrophoneClick}
            disabled={micStarting || (!isOnline && !isListening)}
            aria-label={isListening ? 'Stop dictation' : !isOnline ? 'Dictation unavailable offline' : 'Start dictation'}
            title={isListening ? 'Stop dictation' : !isOnline ? 'Reconnect to the internet to dictate' : 'Start dictation'}
          >
            {isProcessing && !isListening
              ? <LoaderCircle className="button-spinner" size={22} />
              : isListening
                ? <Square size={18} fill="currentColor" />
                : <Mic size={22} strokeWidth={1.8} />}
          </button>
          <h2>{!isOnline && !isListening ? 'You’re offline' : micStarting ? 'Getting things ready' : isListening ? 'Vox is listening' : isProcessing ? statusText : 'Ready to dictate'}</h2>
          <p className="studio-description">
            {!isOnline && !isListening
              ? 'Vox needs an internet connection to stream audio and transcribe with OpenAI.'
              : captureSource === 'shortcut'
                ? 'Press Ctrl + Shift + Space again or stop here to finish.'
                : isListening
                  ? 'Speak naturally. Your words will appear in the transcript below.'
                  : isProcessing
                    ? 'Your audio is being prepared. This should only take a moment.'
                    : 'Click the microphone or use your global shortcut to begin.'}
          </p>
          <div className={`voice-waveform ${isListening ? 'listening' : ''} ${isSpeaking ? 'speaking' : ''}`} role="img" aria-label={isSpeaking ? 'Voice activity detected' : isListening ? 'Waiting for speech' : 'Microphone idle'}>
            {waveformHeights.map((height, index) => (
              <span key={index} style={{ height: `${height}px` }} />
            ))}
          </div>
        </div>

        {!isListening && !micStarting && apiKeyConfigured === false && (
          <button className="quiet-action" type="button" onClick={onOpenSettings}>
            Add your OpenAI API key
          </button>
        )}
      </section>

      {recoveryNeeded && (
        <section className="audio-recovery" role="status">
          <div className="recovery-copy">
            <strong>That recording may be incomplete.</strong>
            <p>{captureSummary?.transcriptionError
              ? 'Vox could not finish this transcription. Export the audio if you would like to try again.'
              : 'Some audio may be missing. Check your microphone and try another dictation.'}</p>
            {exportedWavPath && <small>Audio exported to {exportedWavPath}</small>}
            {wavExportError && <small className="recovery-error">{wavExportError}</small>}
          </div>
          <button className="secondary-button" type="button" onClick={onExportAudio} disabled={isExportingWav}>
            {isExportingWav ? 'Exporting…' : 'Export audio'}
          </button>
        </section>
      )}

      <section className="transcript-card">
        <div className="transcript-header">
          <div>
            <h2>Transcript</h2>
            <p>Your words appear here as you speak.</p>
          </div>
          <span className={`transcript-status ${isListening || isProcessing ? 'active' : ''}`}>
            <span className="transcript-status-dot" />
            {transcriptStatusText}
          </span>
        </div>

        <div className={`transcript-content ${transcript || transcriptPartial ? 'has-transcript' : 'is-empty'}`} aria-live="polite" aria-atomic="false">
          {transcript || transcriptPartial ? (
            <p>
              {transcript}
              {transcriptPartial && <span className="transcript-partial">{transcriptPartial}</span>}
            </p>
          ) : (
            <div className="transcript-placeholder">
              <span className="placeholder-mark">Aa</span>
              <span>Your transcript will appear here.</span>
            </div>
          )}
          {transcriptionStatus === 'finalizing' && <small className="transcript-processing">Finishing your transcript…</small>}
        </div>

        {rawTranscript && rawTranscript !== transcript && (
          <details className="raw-transcript-details">
            <summary>View original transcription</summary>
            <div className="raw-transcript-body">
              <p>{rawTranscript}</p>
              <button className="secondary-button copy-button" type="button" onClick={onCopyRawTranscript}>
                <Copy size={14} /> Copy original
              </button>
            </div>
          </details>
        )}

        <div className="transcript-footer">
          <span className="transcript-word-count">{transcript.trim() ? `${transcript.trim().split(/\s+/).length} words` : 'No transcript yet'}</span>
          <button className="secondary-button copy-button" type="button" onClick={onCopyTranscript} disabled={!transcript.trim()}>
            <Copy size={14} /> Copy transcript
          </button>
        </div>

        {textInsertionResult && (
          <div className={`insertion-notice ${textInsertionResult.status}`} role="status">
            {textInsertionResult.status === 'inserted'
              ? <><Check size={14} /> Added to your app.</>
              : textInsertionResult.status === 'copied'
                ? <><Check size={14} /> Copied. Paste it wherever you need it.</>
                : <><AlertCircle size={14} /> {textInsertionResult.message}</>}
          </div>
        )}

        {transcriptionError && (
          <div className="inline-message error-message" role="alert">
            {transcriptionError.match(/empty transcript|no transcript|no speech|no words/i)
              ? 'Vox didn’t catch any words this time. Try speaking a little closer to the microphone.'
              : transcriptionError}
          </div>
        )}
        {micError && !transcriptionError && (
          <div className="inline-message error-message" role="alert">
            {micError}
          </div>
        )}
      </section>

      {micWarning && (
        <div className="inline-message warning-message" role="status">
          <AlertCircle size={15} /> {micWarning}
        </div>
      )}
    </div>
  )
}
