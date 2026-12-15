import type { FormEvent, Dispatch, SetStateAction } from 'react'
import { AlignLeft, Eye, EyeOff, Monitor, Moon, ShieldCheck, Sun, Volume2, WandSparkles } from 'lucide-react'
import type { ThemeMode } from '../types'

type SettingsPageProps = {
  themeMode: ThemeMode
  setThemeMode: Dispatch<SetStateAction<ThemeMode>>
  apiKeyConfigured: boolean | null
  apiKeyInput: string
  setApiKeyInput: (value: string) => void
  showApiKey: boolean
  setShowApiKey: Dispatch<SetStateAction<boolean>>
  isSavingApiKey: boolean
  isRemovingApiKey: boolean
  apiKeyError: string | null
  apiKeyNotice: string | null
  saveApiKey: (event: FormEvent<HTMLFormElement>) => void
  removeApiKey: () => void
  dictationSoundsEnabled: boolean
  setDictationSoundsEnabled: (value: boolean) => void
  transcriptCleanupEnabled: boolean
  setTranscriptCleanupEnabled: (value: boolean) => void
  faithfulModeEnabled: boolean
  setFaithfulModeEnabled: (value: boolean) => void
}

function ThemeIcon({ theme }: { theme: ThemeMode }) {
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor
  return <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
}

export default function SettingsPage({
  themeMode,
  setThemeMode,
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
  transcriptCleanupEnabled,
  setTranscriptCleanupEnabled,
  faithfulModeEnabled,
  setFaithfulModeEnabled,
}: SettingsPageProps) {
  return (
    <div className="settings-page">
      <div className="page-heading">
        <div>
          <h1>Preferences</h1>
          <p>Configure Vox to fit the way you work.</p>
        </div>
      </div>

      <section className="settings-section" id="appearance">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><Sun size={17} /></div>
          <div>
            <h2>Appearance</h2>
            <p>Choose how Vox looks on this device.</p>
          </div>
        </div>
        <div className="settings-section-content">
          <div className="settings-row-copy">
            <strong>Theme</strong>
            <span>Use your preferred colour scheme.</span>
          </div>
          <div className="theme-options" role="group" aria-label="Appearance theme">
            {(['light', 'dark', 'system'] as ThemeMode[]).map((theme) => (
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
        </div>
      </section>

      <section className="settings-section" id="connection">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><ShieldCheck size={17} /></div>
          <div>
            <h2>Connection</h2>
            <p>Vox uses your OpenAI API key for cloud transcription.</p>
          </div>
          <span className={`key-status ${apiKeyConfigured ? 'configured' : ''}`}>
            {apiKeyConfigured === null ? 'Checking' : apiKeyConfigured ? 'Key saved' : 'Not configured'}
          </span>
        </div>

        <div className="settings-section-content settings-connection-content">
          <div className="connection-state">
            <span className={`connection-indicator ${apiKeyConfigured ? 'configured' : ''}`} />
            <span>{apiKeyConfigured ? 'Your API key is stored securely on this device.' : 'Add an API key to start dictating.'}</span>
          </div>

          <form onSubmit={saveApiKey} className="key-form">
            <label htmlFor="openai-api-key">OpenAI API key</label>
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
                className="secondary-button input-action"
              >
                {showApiKey ? <><EyeOff size={15} /> Hide</> : <><Eye size={15} /> Show</>}
              </button>
            </div>
            <div className="key-actions">
              <button
                className="primary-button"
                type="submit"
                disabled={isSavingApiKey || isRemovingApiKey || !apiKeyInput.trim()}
              >
                {isSavingApiKey ? 'Saving…' : apiKeyConfigured ? 'Replace key' : 'Save key'}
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

          {apiKeyError && <div className="inline-message error-message" role="alert">{apiKeyError}</div>}
          {apiKeyNotice && <div className="inline-message success-message" role="status">{apiKeyNotice}</div>}

          <div className="privacy-detail">
            <strong>How your key and audio are handled</strong>
            <p>
              The key is stored using Windows Credential Manager and is accessed by native code. Vox does not include a shared API key. Dictation audio is sent to OpenAI and usage is billed by OpenAI. When transcript cleanup is enabled, the resulting text is also sent to OpenAI for punctuation and formatting. Create a key at <code>platform.openai.com/api-keys</code>.
            </p>
          </div>
        </div>
      </section>

      <section className="settings-section" id="dictation-preferences">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><Volume2 size={17} /></div>
          <div>
            <h2>Dictation preferences</h2>
            <p>Control how Vox captures and prepares your words.</p>
          </div>
        </div>
        <div className="settings-preference-list">
          <div className="preference-row">
            <div className="preference-icon"><Volume2 size={16} /></div>
            <div className="preference-copy">
              <strong>Sound cues</strong>
              <span>Play a quiet sound when dictation starts and stops.</span>
            </div>
            <label className="switch" aria-label="Play start and stop sounds">
              <input
                type="checkbox"
                checked={dictationSoundsEnabled}
                onChange={(event) => setDictationSoundsEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className="preference-row">
            <div className="preference-icon"><WandSparkles size={16} /></div>
            <div className="preference-copy">
              <strong>Transcript cleanup</strong>
              <span>Add punctuation, follow clear spoken corrections, and format clearly spoken lists. The finished text is sent to OpenAI for this step.</span>
            </div>
            <label className="switch" aria-label="Polish dictated text">
              <input
                type="checkbox"
                checked={transcriptCleanupEnabled}
                onChange={(event) => setTranscriptCleanupEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className="preference-row">
            <div className="preference-icon"><AlignLeft size={16} /></div>
            <div className="preference-copy">
              <strong>Faithful mode</strong>
              <span>Keep recognized words and their order; add only basic punctuation. Requires transcript cleanup.</span>
            </div>
            <label className={`switch ${!transcriptCleanupEnabled ? 'switch-disabled' : ''}`} aria-label="Use faithful transcript mode">
              <input
                type="checkbox"
                checked={faithfulModeEnabled}
                disabled={!transcriptCleanupEnabled}
                onChange={(event) => setFaithfulModeEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
        </div>
      </section>
    </div>
  )
}
