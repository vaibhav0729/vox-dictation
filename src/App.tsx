import { getCurrentWindow } from '@tauri-apps/api/window'
import DictationOverlay from './DictationOverlay'
import AppShell from './components/layout/AppShell'
import DictationPage from './pages/DictationPage'
import SettingsPage from './pages/SettingsPage'
import PersonalVocabularyPage from './pages/PersonalVocabularyPage'
import UsagePage from './pages/UsagePage'
import useVoxController from './hooks/useVoxController'
import './App.css'

function MainApp() {
  const controller = useVoxController()
  const {
    themeMode,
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
    dismissQuotaBanner,
    toasts,
    dismissToast,
    handleMicrophoneClick,
    copyTranscriptToClipboard,
    exportLastCaptureWav,
  } = controller

  return (
    <AppShell
      currentView={currentView}
      themeMode={themeMode}
      isOnline={isOnline}
      isCheckingConnection={isCheckingConnection}
      onRecheckConnection={() => void recheckInternetConnection()}
      quotaExhaustedMessage={quotaExhaustedMessage}
      onDismissQuotaBanner={dismissQuotaBanner}
      toasts={toasts}
      onDismissToast={dismissToast}
      onNavigate={(view) => {
        setCurrentView(view)
        if (view === 'usage') void refreshUsageData()
      }}
    >
      {currentView === 'vocabulary' ? (
        <PersonalVocabularyPage
          terms={personalVocabulary}
          onChange={setPersonalVocabulary}
        />
      ) : currentView === 'settings' ? (
        <SettingsPage
          themeMode={themeMode}
          setThemeMode={controller.setThemeMode}
          apiKeyConfigured={apiKeyConfigured}
          apiKeyInput={apiKeyInput}
          setApiKeyInput={setApiKeyInput}
          showApiKey={showApiKey}
          setShowApiKey={setShowApiKey}
          isSavingApiKey={isSavingApiKey}
          isRemovingApiKey={isRemovingApiKey}
          apiKeyError={apiKeyError}
          apiKeyNotice={apiKeyNotice}
          saveApiKey={(event) => void saveApiKey(event)}
          removeApiKey={() => void removeApiKey()}
          dictationSoundsEnabled={dictationSoundsEnabled}
          setDictationSoundsEnabled={setDictationSoundsEnabled}
          backgroundNotificationsEnabled={backgroundNotificationsEnabled}
          setBackgroundNotificationsEnabled={setBackgroundNotificationsEnabled}
          autostartEnabled={autostartEnabled}
          isUpdatingAutostart={isUpdatingAutostart}
          onToggleAutostart={(enabled) => void toggleAutostart(enabled)}
          transcriptCleanupEnabled={transcriptCleanupEnabled}
          setTranscriptCleanupEnabled={setTranscriptCleanupEnabled}
          formattingEffort={formattingEffort}
          setFormattingEffort={setFormattingEffort}
          faithfulModeEnabled={faithfulModeEnabled}
          setFaithfulModeEnabled={setFaithfulModeEnabled}
          automaticContextEnabled={automaticContextEnabled}
          setAutomaticContextEnabled={setAutomaticContextEnabled}
          browserScreenContextEnabled={browserScreenContextEnabled}
          setBrowserScreenContextEnabled={setBrowserScreenContextEnabled}
          defaultContextMode={defaultContextMode}
          setDefaultContextMode={setDefaultContextMode}
          isOnline={isOnline}
        />
      ) : currentView === 'usage' ? (
        <UsagePage
          usageData={usageData}
          usageError={usageError}
          appUsage={appUsage}
          onSetAppAttributionEnabled={(enabled) => void setAppAttributionEnabled(enabled)}
          onClearUsageData={() => void clearUsageData()}
        />
      ) : (
        <DictationPage
          isListening={isListening}
          isSpeaking={isSpeaking}
          isProcessing={isProcessing}
          micStarting={micStarting}
          statusText={statusText}
          transcriptStatusText={transcriptStatusText}
          captureSource={captureSource}
          waveformHeights={waveformHeights}
          audioReactiveStyle={audioReactiveStyle}
          apiKeyConfigured={apiKeyConfigured}
          isOnline={isOnline}
          transcript={transcript}
          rawTranscript={rawTranscript}
          transcriptPartial={transcriptPartial}
          transcriptionStatus={transcriptionStatus}
          textInsertionResult={textInsertionResult}
          transcriptionError={transcriptionError}
          micError={micError}
          micWarning={micWarning}
          captureSummary={captureSummary}
          isExportingWav={isExportingWav}
          exportedWavPath={exportedWavPath}
          wavExportError={wavExportError}
          onMicrophoneClick={handleMicrophoneClick}
          onCopyTranscript={() => void copyTranscriptToClipboard()}
          onCopyRawTranscript={() => void copyTranscriptToClipboard(rawTranscript, 'Original transcript')}
          onExportAudio={() => void exportLastCaptureWav()}
          onOpenSettings={() => setCurrentView('settings')}
        />
      )}
    </AppShell>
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
