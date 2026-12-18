import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { disable as disableAutostart, enable as enableAutostart, isEnabled as isAutostartEnabled } from '@tauri-apps/plugin-autostart'
import type {
  AppView,
  AudioCaptureSummary,
  AudioReactiveStyle,
  CaptureSource,
  ContextMode,
  FormattingEffort,
  ThemeMode,
  TextInsertionResult,
  ToastKind,
  ToastMessage,
  TranscriptionStatus,
  UsageData,
  UsageSession,
} from '../types'

type AudioLevelEvent = {
  rms: number
  peak: number
}

type TranscriptionDeltaEvent = {
  itemId?: string | null
  delta: string
}

type TranscriptionCompletedEvent = {
  itemId?: string | null
  transcript: string
  rawTranscript?: string
}

type PendingUsageSession = {
  id: string
  timestampMs: number
  durationMs: number
  wordsEstimate: number
  appName: string | null
  appIcon: string | null
  recorded: boolean
}

function estimatedWordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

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

export default function useVoxController() {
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
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [isCheckingConnection, setIsCheckingConnection] = useState(false)
  const [quotaExhaustedMessage, setQuotaExhaustedMessage] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const [currentView, setCurrentView] = useState<AppView>('dictation')
  const [usageData, setUsageData] = useState<UsageData>({ appAttributionEnabled: false, sessions: [] })
  const [usageError, setUsageError] = useState<string | null>(null)
  const latestTranscriptionErrorRef = useRef<string | null>(null)
  const activeUsageSessionRef = useRef<PendingUsageSession | null>(null)
  const usageCompletionQueueRef = useRef<PendingUsageSession[]>([])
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
  const [rawTranscript, setRawTranscript] = useState('')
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
  const [backgroundNotificationsEnabled, setBackgroundNotificationsEnabled] = useState(() => {
    try {
      return localStorage.getItem('vox.backgroundNotificationsEnabled') !== 'false'
    } catch {
      return true
    }
  })
  const [autostartEnabled, setAutostartEnabled] = useState(true)
  const [isUpdatingAutostart, setIsUpdatingAutostart] = useState(false)
  const [transcriptCleanupEnabled, setTranscriptCleanupEnabled] = useState(() => {
    try {
      return localStorage.getItem('vox.transcriptCleanupEnabled') !== 'false'
    } catch {
      return true
    }
  })
  const [formattingEffort, setFormattingEffort] = useState<FormattingEffort>(() => {
    try {
      const saved = localStorage.getItem('vox.formattingEffort')
      return saved === 'none' || saved === 'low' || saved === 'medium' ? saved : 'low'
    } catch {
      return 'low'
    }
  })
  const [faithfulModeEnabled, setFaithfulModeEnabled] = useState(() => {
    try {
      return localStorage.getItem('vox.faithfulModeEnabled') === 'true'
    } catch {
      return false
    }
  })
  const [automaticContextEnabled, setAutomaticContextEnabled] = useState(() => {
    try { return localStorage.getItem('vox.automaticContextEnabled') !== 'false' } catch { return true }
  })
  const [browserScreenContextEnabled, setBrowserScreenContextEnabled] = useState(() => {
    try { return localStorage.getItem('vox.browserScreenContextEnabled') !== 'false' } catch { return true }
  })
  const [defaultContextMode, setDefaultContextMode] = useState<ContextMode>(() => {
    try {
      const saved = localStorage.getItem('vox.defaultContextMode')
      return saved === 'email' || saved === 'developer' || saved === 'prompt' || saved === 'notes' ? saved : 'general'
    } catch { return 'general' }
  })
  const [personalVocabulary, setPersonalVocabulary] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('vox.personalVocabulary') ?? '[]')
      return Array.isArray(stored)
        ? stored.filter((term): term is string => typeof term === 'string').map((term) => term.trim()).filter(Boolean).slice(0, 100)
        : []
    } catch {
      return []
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
      localStorage.setItem('vox.backgroundNotificationsEnabled', String(backgroundNotificationsEnabled))
    } catch {
      // Notification preference persistence is optional; keep the in-memory setting.
    }
  }, [backgroundNotificationsEnabled])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const initialized = localStorage.getItem('vox.autostartInitialized') === 'true'
        if (!initialized) {
          await enableAutostart()
          try {
            localStorage.setItem('vox.autostartInitialized', 'true')
          } catch {
            // Storage is optional.
          }
          if (!cancelled) setAutostartEnabled(true)
          return
        }
        const enabled = await isAutostartEnabled()
        if (!cancelled) setAutostartEnabled(enabled)
      } catch {
        // Keep default state in non-Tauri preview or if autostart is unavailable.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem('vox.transcriptCleanupEnabled', String(transcriptCleanupEnabled))
    } catch {
      // Keep the current session preference if local storage is unavailable.
    }
  }, [transcriptCleanupEnabled])

  useEffect(() => {
    try {
      localStorage.setItem('vox.formattingEffort', formattingEffort)
    } catch {
      // Keep the selected formatting effort for the current session if storage is unavailable.
    }
  }, [formattingEffort])

  useEffect(() => {
    try {
      localStorage.setItem('vox.faithfulModeEnabled', String(faithfulModeEnabled))
    } catch {
      // Keep the selected mode for the current session if storage is unavailable.
    }
  }, [faithfulModeEnabled])

  useEffect(() => {
    try { localStorage.setItem('vox.automaticContextEnabled', String(automaticContextEnabled)) } catch { /* Keep in-memory preference. */ }
  }, [automaticContextEnabled])

  useEffect(() => {
    try { localStorage.setItem('vox.browserScreenContextEnabled', String(browserScreenContextEnabled)) } catch { /* Keep in-memory preference. */ }
  }, [browserScreenContextEnabled])

  useEffect(() => {
    try { localStorage.setItem('vox.defaultContextMode', defaultContextMode) } catch { /* Keep in-memory preference. */ }
  }, [defaultContextMode])

  useEffect(() => {
    try {
      localStorage.setItem('vox.personalVocabulary', JSON.stringify(personalVocabulary))
    } catch {
      // Keep the active vocabulary in memory if local storage is unavailable.
    }
  }, [personalVocabulary])

  useEffect(() => {
    try {
      localStorage.setItem('vox.theme', themeMode)
    } catch {
      // Theme remains available for the current session if storage is blocked.
    }
  }, [themeMode])

  const refreshUsageData = useCallback(async () => {
    try {
      const data = await invoke<UsageData>('get_usage_data')
      setUsageData(data)
      setUsageError(null)
    } catch (error) {
      setUsageError(`Usage data could not be loaded: ${errorMessage(error)}`)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void invoke<UsageData>('get_usage_data')
      .then((data) => {
        if (cancelled) return
        setUsageData(data)
        setUsageError(null)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setUsageError(`Usage data could not be loaded: ${errorMessage(error)}`)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const recordUsageOutcome = useCallback(async (outcome: UsageSession['outcome'], detail: string | null = null) => {
    const pending = usageCompletionQueueRef.current[0] ?? activeUsageSessionRef.current
    if (!pending || pending.recorded) return
    pending.recorded = true

    try {
      const updated = await invoke<UsageData>('record_usage_session', {
        record: {
          id: pending.id,
          timestampMs: pending.timestampMs,
          durationMs: pending.durationMs,
          wordsEstimate: pending.wordsEstimate,
          appName: pending.appName,
          appIcon: pending.appIcon,
          outcome,
          detail,
        },
      })
      setUsageData(updated)
      setUsageError(null)
      if (usageCompletionQueueRef.current[0] === pending) usageCompletionQueueRef.current.shift()
      if (activeUsageSessionRef.current === pending) activeUsageSessionRef.current = null
    } catch (error) {
      pending.recorded = false
      setUsageError(`Usage session could not be saved: ${errorMessage(error)}`)
    }
  }, [])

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

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const notifyBackgroundError = useCallback(async (title: string, body: string) => {
    if (!backgroundNotificationsEnabled) return
    try {
      const focused = await getCurrentWindow().isFocused().catch(() => document.hasFocus())
      if (focused) return
      let granted = await isPermissionGranted().catch(() => false)
      if (!granted) {
        granted = (await requestPermission().catch(() => 'denied')) === 'granted'
      }
      if (granted) {
        sendNotification({ title, body })
      }
    } catch {
      // OS notification delivery is best-effort and must never interrupt dictation state.
    }
  }, [backgroundNotificationsEnabled])

  const pushToast = useCallback((kind: ToastKind, message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setToasts((current) => [...current.filter((item) => item.message !== message).slice(-2), { id, kind, message }])
    const timeoutMs = kind === 'error' ? 7000 : 4500
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id))
    }, timeoutMs)
  }, [])

  const toggleAutostart = useCallback(async (enabled: boolean) => {
    setIsUpdatingAutostart(true)
    try {
      if (enabled) {
        await enableAutostart()
      } else {
        await disableAutostart()
      }
      setAutostartEnabled(enabled)
    } catch (error) {
      pushToast('error', `Could not update startup setting: ${errorMessage(error)}`)
    } finally {
      setIsUpdatingAutostart(false)
    }
  }, [pushToast])

  const hasInitializedOnlineRef = useRef(false)
  const previousOnlineRef = useRef(isOnline)

  const updateOnlineState = useCallback((nextOnline: boolean) => {
    setIsOnline(nextOnline)
    if (!hasInitializedOnlineRef.current) {
      hasInitializedOnlineRef.current = true
      previousOnlineRef.current = nextOnline
      return
    }
    if (previousOnlineRef.current !== nextOnline) {
      previousOnlineRef.current = nextOnline
      if (nextOnline) {
        pushToast('success', 'Back online. Dictation and settings are ready.')
      } else {
        pushToast('warning', 'Internet connection lost. Dictation is paused.')
      }
    }
  }, [pushToast])

  const recheckInternetConnection = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      updateOnlineState(false)
      return false
    }
    setIsCheckingConnection(true)
    try {
      const reachable = await invoke<boolean>('check_internet_connection')
      updateOnlineState(reachable)
      return reachable
    } catch {
      const fallback = typeof navigator !== 'undefined' ? navigator.onLine : false
      updateOnlineState(fallback)
      return fallback
    } finally {
      setIsCheckingConnection(false)
    }
  }, [updateOnlineState])

  useEffect(() => {
    let cancelled = false
    let timerId: number | undefined
    let inFlight = false
    let offlineAttempt = 0

    const clearScheduled = () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId)
        timerId = undefined
      }
    }

    const scheduleOfflineRetry = () => {
      if (cancelled) return
      clearScheduled()
      const delayMs = Math.min(30_000, 3000 * 2 ** offlineAttempt)
      offlineAttempt = Math.min(offlineAttempt + 1, 4)
      timerId = window.setTimeout(() => {
        if (!cancelled) void probeConnection()
      }, delayMs)
    }

    const probeConnection = async () => {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          updateOnlineState(false)
          scheduleOfflineRetry()
          return
        }
        const reachable = await invoke<boolean>('check_internet_connection')
        if (!cancelled) {
          updateOnlineState(reachable)
          if (reachable) {
            offlineAttempt = 0
            clearScheduled()
          } else {
            scheduleOfflineRetry()
          }
        }
      } catch {
        const fallback = typeof navigator !== 'undefined' ? navigator.onLine : false
        if (!cancelled) {
          updateOnlineState(fallback)
          if (fallback) {
            offlineAttempt = 0
            clearScheduled()
          } else {
            scheduleOfflineRetry()
          }
        }
      } finally {
        inFlight = false
      }
    }

    const handleOffline = () => {
      if (!cancelled) {
        offlineAttempt = 0
        updateOnlineState(false)
        scheduleOfflineRetry()
      }
    }
    const handleOnline = () => {
      if (!cancelled) {
        offlineAttempt = 0
        void probeConnection()
      }
    }
    const handleWake = () => {
      if (!cancelled && document.visibilityState === 'visible') {
        void probeConnection()
      }
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    window.addEventListener('focus', handleWake)
    document.addEventListener('visibilitychange', handleWake)
    void probeConnection()

    return () => {
      cancelled = true
      clearScheduled()
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('focus', handleWake)
      document.removeEventListener('visibilitychange', handleWake)
    }
  }, [updateOnlineState])

  const startCapture = useCallback(
    (source: CaptureSource) => {
      enqueueCaptureCommand(async () => {
        if (captureSourceRef.current !== null) return

        if (!isOnline) {
          const message = 'No internet connection. Reconnect to start dictation.'
          setMicError(message)
          pushToast('warning', message)
          void notifyBackgroundError('Vox is offline', message)
          return
        }

        if (apiKeyConfigured !== true) {
          const message =
            apiKeyConfigured === false
              ? 'Add your OpenAI API key in Settings before starting dictation.'
              : 'Vox is still checking whether an OpenAI API key is configured.'
          setMicError(message)
          pushToast('warning', message)
          if (apiKeyConfigured === false) {
            void notifyBackgroundError('OpenAI API key needed', 'Open Vox Settings to add your API key.')
            setCurrentView('settings')
          }
          return
        }

        setMicStarting(true)
        setMicError(null)
        setMicWarning(null)
        setTranscriptionError(null)
        latestTranscriptionErrorRef.current = null
        setTextInsertionResult(null)
        setTranscriptionStatus('connecting')
        setTranscript('')
        setRawTranscript('')
        setTranscriptPartial('')
        setExportedWavPath(null)
        setWavExportError(null)

        let transcriptionStarted = false
        const contextSessionId = crypto.randomUUID()

        try {
          setCaptureSummary(null)

          // Capture context before Vox displays its floating overlay. The
          // native command keeps any screenshot in memory and classifies in
          // the background, without delaying microphone startup.
          await invoke('prepare_dictation_context', {
            sessionId: contextSessionId,
            source,
            automaticEnabled: automaticContextEnabled && transcriptCleanupEnabled,
            browserScreenshotsEnabled: browserScreenContextEnabled,
            defaultMode: defaultContextMode,
          }).catch(() => undefined)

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
          await invoke('start_transcription', {
            source,
            contextSessionId,
            defaultContextMode,
            polishTranscript: transcriptCleanupEnabled,
            formattingEffort,
            personalVocabulary: transcriptCleanupEnabled && !faithfulModeEnabled ? personalVocabulary : [],
            faithfulMode: transcriptCleanupEnabled && faithfulModeEnabled,
          })
          transcriptionStarted = true
          setTranscriptionStatus('connected')

          // start_microphone attaches its processing worker to that session.
          await invoke('start_microphone')

          captureSourceRef.current = source
          setCaptureSource(source)
          setMicActive(true)
          const appName = usageData.appAttributionEnabled
            ? await invoke<string | null>('get_captured_app_name').catch(() => null)
            : null
          const appIcon = appName && usageData.appAttributionEnabled
            ? await invoke<string | null>('get_captured_app_icon').catch(() => null)
            : null
          activeUsageSessionRef.current = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
            timestampMs: Date.now(),
            durationMs: 0,
            wordsEstimate: 0,
            appName,
            appIcon,
            recorded: false,
          }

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
    [apiKeyConfigured, automaticContextEnabled, browserScreenContextEnabled, defaultContextMode, dictationSoundsEnabled, enqueueCaptureCommand, faithfulModeEnabled, formattingEffort, isOnline, notifyBackgroundError, personalVocabulary, pushToast, transcriptCleanupEnabled, usageData.appAttributionEnabled],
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
          if (activeUsageSessionRef.current) {
            activeUsageSessionRef.current.durationMs = summary.durationMs
            usageCompletionQueueRef.current.push(activeUsageSessionRef.current)
            activeUsageSessionRef.current = null
          }

          captureSourceRef.current = null
          setCaptureSource(null)
          setMicActive(false)
          setMicLevel(0)
          shortcutActiveRef.current = false

          if (providerFailure) {
            const message = latestTranscriptionErrorRef.current ?? (providerFailure === 'disconnected'
              ? 'OpenAI Realtime disconnected. Recording stopped; the captured audio is available for WAV export.'
              : 'OpenAI Realtime failed. Recording stopped; the captured audio is available for WAV export.')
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
            void recordUsageOutcome('transcription_failed', message)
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
            void recordUsageOutcome('transcription_failed', summary.transcriptionError)
            return
          }

          setTranscriptionStatus('finalizing')
          await invoke('commit_transcription')
        } catch (error) {
          const message = errorMessage(error)
          setMicError(message)
          setTranscriptionError(message)
          setTranscriptionStatus('error')
          pushToast('error', message)
          const lower = message.toLowerCase()
          const title = lower.includes('quota') || lower.includes('spend limit')
            ? 'OpenAI quota reached'
            : lower.includes('rejected') || lower.includes('401') || lower.includes('api key')
              ? 'OpenAI API key rejected'
              : lower.includes('microphone') || lower.includes('audio')
                ? 'Microphone unavailable'
                : 'Dictation failed'
          void notifyBackgroundError(title, message)
          void invoke('set_dictation_overlay_state', { state: 'error' }).catch(() => undefined)
          setTimeout(() => {
            void invoke('hide_dictation_overlay').catch(() => undefined)
          }, 3000)
          try {
            await invoke('cancel_transcription')
          } catch {
            // The Realtime session may already have closed.
          }
          void recordUsageOutcome('transcription_failed', errorMessage(error))
        } finally {
          setMicStarting(false)
        }
      })
    },
    [dictationSoundsEnabled, enqueueCaptureCommand, notifyBackgroundError, pushToast, recordUsageOutcome],
  )


  const copyTranscriptToClipboard = async (text = transcript, label = 'Transcript') => {
    if (!text.trim()) return

    try {
      await invoke('copy_transcript_to_clipboard', { transcript: text })
      setTextInsertionResult({
        status: 'copied',
        message: `${label} copied to the clipboard.`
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
      const msg = 'Enter your OpenAI API key first.'
      setApiKeyError(msg)
      setApiKeyNotice(null)
      pushToast('warning', msg)
      return
    }
    if (!isOnline) {
      const msg = 'No internet connection. Connect to verify and save your OpenAI API key.'
      setApiKeyError(msg)
      setApiKeyNotice(null)
      pushToast('warning', msg)
      return
    }

    setIsSavingApiKey(true)
    setApiKeyError(null)
    setApiKeyNotice(null)

    try {
      await invoke('save_openai_api_key', { apiKey })
      setApiKeyConfigured(true)
      setQuotaExhaustedMessage(null)
      setApiKeyInput('')
      setShowApiKey(false)
      const msg = 'OpenAI API key verified and saved securely on this device.'
      setApiKeyNotice(msg)
      pushToast('success', msg)
    } catch (error) {
      const msg = errorMessage(error)
      setApiKeyError(msg)
      pushToast('error', msg)
      void recheckInternetConnection()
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
      setQuotaExhaustedMessage(null)
      setApiKeyInput('')
      setShowApiKey(false)
      const msg = 'Saved API key removed from this device.'
      setApiKeyNotice(msg)
      pushToast('warning', msg)
    } catch (error) {
      const msg = errorMessage(error)
      setApiKeyError(msg)
      pushToast('error', msg)
      void recheckInternetConnection()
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
    if (micStarting) return

    if (captureSource !== null) {
      stopCapture()
    } else {
      startCapture('manual')
    }
  }

  const cancelCapture = useCallback(() => {
    enqueueCaptureCommand(async () => {
      const activeSource = captureSourceRef.current
      if (activeSource === null) return

      setMicStarting(true)
      // Close the input stream without committing its audio buffer. Keep
      // cancelling even if cleanup of the local audio buffer reports an error.
      await invoke('stop_microphone').catch(() => undefined)
      await invoke('discard_last_capture').catch(() => undefined)
      captureSourceRef.current = null
      setCaptureSource(null)
      setMicActive(false)
      setMicLevel(0)
      shortcutActiveRef.current = false
      shortcutToggleVersionRef.current += 1
      activeUsageSessionRef.current = null
      setTranscript('')
      setTranscriptPartial('')
      setTextInsertionResult(null)
      setTranscriptionError(null)
      setTranscriptionStatus('cancelled')
      await invoke('cancel_transcription').catch(() => undefined)
      await invoke('clear_text_insertion_target').catch(() => undefined)
      await invoke('hide_dictation_overlay').catch(() => undefined)
      setMicStarting(false)
    })
  }, [enqueueCaptureCommand])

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
            pushToast('error', event.payload)
            void notifyBackgroundError('Microphone unavailable', event.payload)
          }),

          listen<string>('push-to-talk', (event) => {
            if (disposed || event.payload !== 'pressed') return

            toggleShortcutCapture()
          }),
          listen('dictation-overlay-stop', () => {
            if (disposed || captureSourceRef.current === null) return
            shortcutToggleVersionRef.current += 1
            shortcutActiveRef.current = false
            stopCapture()
          }),
          listen('dictation-overlay-cancel', () => {
            if (disposed || captureSourceRef.current === null) return
            cancelCapture()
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
            latestTranscriptionErrorRef.current = null
            setTranscript(event.payload.transcript)
            setRawTranscript(event.payload.rawTranscript ?? event.payload.transcript)
            const pendingUsage = usageCompletionQueueRef.current[0] ?? activeUsageSessionRef.current
            if (pendingUsage) {
              pendingUsage.wordsEstimate = estimatedWordCount(event.payload.transcript)
            }
            setTranscriptPartial('')
            setTranscriptionError(null)
            setTranscriptionStatus('inserting')
          }),

          listen<TextInsertionResult>('text-insertion-result', (event) => {
            if (disposed) return
            setTextInsertionResult(event.payload)
            const outcome = event.payload.status === 'error' ? 'insertion_failed' : event.payload.status
            if (event.payload.status === 'error') {
              pushToast('error', event.payload.message)
              void notifyBackgroundError('Could not insert text', event.payload.message)
            }
            void recordUsageOutcome(outcome, event.payload.status === 'error' ? event.payload.message : null)
          }),

          listen<string>('transcription-status', (event) => {
            if (disposed) return
            const next = event.payload as TranscriptionStatus
            setTranscriptionStatus(next)
            if ((next === 'error' || next === 'disconnected') && captureSourceRef.current !== null) {
              stopCapture(undefined, next)
            } else if (next === 'error' || next === 'disconnected') {
              void recordUsageOutcome('transcription_failed', latestTranscriptionErrorRef.current ?? 'The transcription connection ended before a final result arrived.')
            }
          }),

          listen<string>('transcription-error', (event) => {
            if (disposed) return
            latestTranscriptionErrorRef.current = event.payload
            setTranscriptionError(event.payload)
            setTranscriptionStatus('error')
            pushToast('error', event.payload)
            const lower = event.payload.toLowerCase()
            if (!lower.includes('quota') && !lower.includes('spend limit')) {
              const title = lower.includes('rejected') || lower.includes('invalid_api_key')
                ? 'OpenAI API key rejected'
                : 'Dictation error'
              void notifyBackgroundError(title, event.payload)
            }
          }),

          listen<string>('openai-quota-exhausted', (event) => {
            if (disposed) return
            setQuotaExhaustedMessage(event.payload)
            void notifyBackgroundError('OpenAI quota or spend limit reached', event.payload)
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
  }, [toggleShortcutCapture, stopCapture, cancelCapture, recordUsageOutcome, pushToast, notifyBackgroundError])

  const isListening = micActive
  const audioStrength = isListening ? Math.min(1, micLevel * 12) : 0
  const isSpeaking = audioStrength > 0.12
  const isProcessing = micStarting || ['connecting', 'finalizing', 'formatting', 'inserting'].includes(transcriptionStatus)
  const statusText = transcriptionStatus === 'connecting'
    ? 'Connecting'
    : transcriptionStatus === 'formatting'
      ? 'Polishing text'
      : transcriptionStatus === 'finalizing' || transcriptionStatus === 'inserting'
      ? 'Finishing up'
      : micStarting
        ? 'Getting ready'
        : isListening
          ? 'Listening'
          : 'Ready'

  const transcriptStatusText = transcriptionStatus === 'formatting'
    ? 'Polishing text'
    : transcriptionStatus === 'inserting'
    ? 'Adding text'
    : transcriptionStatus === 'finalizing'
      ? 'Finishing'
      : transcriptionStatus === 'completed'
        ? textInsertionResult?.status === 'inserted'
          ? 'Added'
          : textInsertionResult?.status === 'copied'
            ? 'Copied'
            : textInsertionResult?.status === 'error'
              ? 'Not added'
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
    const height = 3 + audioStrength * 34 * variation

    return Math.min(38, height)
  })

  const audioReactiveStyle = {
    '--audio-strength': audioStrength,
  } as AudioReactiveStyle

  const appUsage = Object.values(usageData.sessions.reduce<Record<string, { name: string; icon?: string; durationMs: number; sessions: number }>>((groups, session) => {
    if (!session.appName) return groups
    const key = session.appName.toLowerCase()
    const group = groups[key] ?? { name: session.appName, icon: usageData.appIcons?.[session.appName], durationMs: 0, sessions: 0 }
    group.durationMs += session.durationMs
    group.sessions += 1
    groups[key] = group
    return groups
  }, {})).sort((left, right) => right.durationMs - left.durationMs)

  const setAppAttributionEnabled = async (enabled: boolean) => {
    setUsageData((current) => ({ ...current, appAttributionEnabled: enabled }))
    setUsageError(null)
    try {
      const updated = await invoke<UsageData>('set_app_attribution', { enabled })
      setUsageData(updated)
    } catch (error) {
      setUsageError(`App attribution setting could not be saved: ${errorMessage(error)}`)
      void refreshUsageData()
    }
  }

  const clearUsageData = async () => {
    try {
      const updated = await invoke<UsageData>('clear_usage_data')
      setUsageData(updated)
      setUsageError(null)
    } catch (error) {
      setUsageError(`Usage data could not be cleared: ${errorMessage(error)}`)
    }
  }


  return {
    themeMode,
    setThemeMode,
    currentView,
    setCurrentView,
    refreshUsageData,
    apiKeyConfigured,
    apiKeyInput,
    setApiKeyInput,
    showApiKey,
    setShowApiKey,
    isSavingApiKey,
    isRemovingApiKey,
    apiKeyError,
    apiKeyNotice,
    saveApiKey,
    removeApiKey,
    dictationSoundsEnabled,
    setDictationSoundsEnabled,
    backgroundNotificationsEnabled,
    setBackgroundNotificationsEnabled,
    autostartEnabled,
    isUpdatingAutostart,
    toggleAutostart,
    transcriptCleanupEnabled,
    setTranscriptCleanupEnabled,
    formattingEffort,
    setFormattingEffort,
    faithfulModeEnabled,
    setFaithfulModeEnabled,
    automaticContextEnabled,
    setAutomaticContextEnabled,
    browserScreenContextEnabled,
    setBrowserScreenContextEnabled,
    defaultContextMode,
    setDefaultContextMode,
    personalVocabulary,
    setPersonalVocabulary,
    usageData,
    usageError,
    appUsage,
    setAppAttributionEnabled,
    clearUsageData,
    isListening,
    isSpeaking,
    isProcessing,
    micStarting,
    statusText,
    transcriptStatusText,
    captureSource,
    waveformHeights,
    audioReactiveStyle,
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
    isOnline,
    isCheckingConnection,
    recheckInternetConnection,
    quotaExhaustedMessage,
    dismissQuotaBanner: () => setQuotaExhaustedMessage(null),
    toasts,
    dismissToast,
    handleMicrophoneClick,
    copyTranscriptToClipboard,
    exportLastCaptureWav,
  }
}
