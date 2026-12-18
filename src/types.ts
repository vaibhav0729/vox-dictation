import type { CSSProperties } from 'react'

export type AppView = 'dictation' | 'vocabulary' | 'usage' | 'settings'
export type ThemeMode = 'system' | 'light' | 'dark'
export type CaptureSource = 'manual' | 'shortcut'
export type ContextMode = 'general' | 'email' | 'developer' | 'prompt' | 'notes'
export type FormattingEffort = 'none' | 'low' | 'medium'
export type ToastKind = 'error' | 'success' | 'warning'
export type ToastMessage = {
  id: string
  kind: ToastKind
  message: string
}

export type AudioCaptureSummary = {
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

export type TranscriptionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'finalizing'
  | 'formatting'
  | 'inserting'
  | 'completed'
  | 'cancelled'
  | 'disconnected'
  | 'error'

export type TextInsertionResult = {
  status: 'inserted' | 'copied' | 'error'
  message: string
}

export type UsageSession = {
  id: string
  timestampMs: number
  durationMs: number
  wordsEstimate: number
  appName: string | null
  outcome: 'inserted' | 'copied' | 'insertion_failed' | 'transcription_failed' | 'error'
  detail: string | null
}

export type UsageData = {
  appAttributionEnabled: boolean
  sessions: UsageSession[]
  appIcons?: Record<string, string>
}

export type AppUsageItem = {
  name: string
  icon?: string
  durationMs: number
  sessions: number
}

export type AudioReactiveStyle = CSSProperties & {
  '--audio-strength': number
}
