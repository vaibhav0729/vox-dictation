import type { FormEvent, Dispatch, SetStateAction } from 'react'
import { AlignLeft, Bell, Eye, EyeOff, Gauge, Monitor, Moon, Power, ScanEye, ShieldCheck, Sun, Volume2, WandSparkles } from 'lucide-react'
import type { ContextMode, FormattingEffort, ThemeMode } from '../types'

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
  backgroundNotificationsEnabled: boolean
  setBackgroundNotificationsEnabled: (value: boolean) => void
  autostartEnabled: boolean
  isUpdatingAutostart: boolean
  onToggleAutostart: (value: boolean) => void
  transcriptCleanupEnabled: boolean
  setTranscriptCleanupEnabled: (value: boolean) => void
  formattingEffort: FormattingEffort
  setFormattingEffort: (value: FormattingEffort) => void
  faithfulModeEnabled: boolean
  setFaithfulModeEnabled: (value: boolean) => void
  automaticContextEnabled: boolean
  setAutomaticContextEnabled: (value: boolean) => void
  browserScreenContextEnabled: boolean
  setBrowserScreenContextEnabled: (value: boolean) => void
  defaultContextMode: ContextMode
  setDefaultContextMode: (value: ContextMode) => void
  isOnline: boolean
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
  backgroundNotificationsEnabled,
  setBackgroundNotificationsEnabled,
  autostartEnabled,
  isUpdatingAutostart,
  onToggleAutostart,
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
  isOnline,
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
                disabled={!isOnline || isSavingApiKey || isRemovingApiKey || !apiKeyInput.trim()}
              >
                {isSavingApiKey ? 'Verifying…' : apiKeyConfigured ? 'Replace key' : 'Save key'}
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

      <section className="settings-section" id="context-modes">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><ScanEye size={17} /></div>
          <div>
            <h2>Context &amp; modes</h2>
            <p>Choose formatting for the app or page you are dictating into.</p>
          </div>
        </div>
        <div className="settings-preference-list">
          <div className={`preference-row ${!isOnline || !transcriptCleanupEnabled ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><WandSparkles size={16} /></div>
            <div className="preference-copy">
              <strong>Automatically choose a mode</strong>
              <span>Requires Transcript cleanup. Vox sends the active app name and executable to OpenAI, or browser screen context when enabled, to choose a formatting style. Dictation starts while context is being checked.</span>
            </div>
            <label className="switch" aria-label="Automatically choose a dictation mode">
              <input type="checkbox" checked={automaticContextEnabled} disabled={!isOnline || !transcriptCleanupEnabled} onChange={(event) => setAutomaticContextEnabled(event.target.checked)} />
              <span className="switch-track" />
            </label>
          </div>
          <div className={`preference-row ${!isOnline || !automaticContextEnabled || !transcriptCleanupEnabled ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><ScanEye size={16} /></div>
            <div className="preference-copy">
              <strong>Browser screen context</strong>
              <span>For browser windows only, Vox sends one screenshot of the active window—which may show page content and URL text—and, when available, the site hostname to OpenAI to choose a mode. Vox does not save the screenshot or keep it in usage history. Native apps use app name and executable details without a screenshot.</span>
            </div>
            <label className={`switch ${!isOnline || !automaticContextEnabled || !transcriptCleanupEnabled ? 'switch-disabled' : ''}`} aria-label="Use screenshots for browser context">
              <input type="checkbox" checked={browserScreenContextEnabled} disabled={!isOnline || !automaticContextEnabled || !transcriptCleanupEnabled} onChange={(event) => setBrowserScreenContextEnabled(event.target.checked)} />
              <span className="switch-track" />
            </label>
          </div>
          <div className={`preference-row context-default-row ${!transcriptCleanupEnabled ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><AlignLeft size={16} /></div>
            <div className="preference-copy">
              <strong>Default mode</strong>
              <span>Used when automatic selection is off or Vox cannot confidently identify the app or page.</span>
            </div>
            <select aria-label="Default context mode" value={defaultContextMode} disabled={!transcriptCleanupEnabled} onChange={(event) => setDefaultContextMode(event.target.value as ContextMode)}>
              <option value="general">General</option>
              <option value="email">Email</option>
              <option value="developer">Developer</option>
              <option value="prompt">Prompt</option>
              <option value="notes">Notes</option>
            </select>
          </div>
          <div className="context-mode-list" aria-label="Available formatting modes">
            <div><strong>General</strong><span>Natural punctuation and readable sentences.</span></div>
            <div><strong>Email</strong><span>Professional formatting; Vox won’t invent greetings or sign-offs.</span></div>
            <div><strong>Developer</strong><span>Preserves technical terms, identifiers, and commands.</span></div>
            <div><strong>Prompt</strong><span>Preserves instructions, details, and constraints.</span></div>
            <div><strong>Notes</strong><span>Organizes spoken points into bullets without adding facts.</span></div>
          </div>
        </div>
      </section>

      <section className="settings-section" id="app-behavior">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><Power size={17} /></div>
          <div>
            <h2>App &amp; alerts</h2>
            <p>Control startup behavior, background alerts, and sound cues.</p>
          </div>
        </div>
        <div className="settings-preference-list">
          <div className="preference-row">
            <div className="preference-icon"><Power size={16} /></div>
            <div className="preference-copy">
              <strong>Launch at startup</strong>
              <span>Start Vox silently in the system tray on sign-in so the global shortcut always works.</span>
            </div>
            <label className={`switch ${isUpdatingAutostart ? 'switch-disabled' : ''}`} aria-label="Launch Vox at startup">
              <input
                type="checkbox"
                checked={autostartEnabled}
                disabled={isUpdatingAutostart}
                onChange={(event) => onToggleAutostart(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className="preference-row">
            <div className="preference-icon"><Bell size={16} /></div>
            <div className="preference-copy">
              <strong>Background notifications</strong>
              <span>Notify when a dictation error occurs while Vox is in the background.</span>
            </div>
            <label className="switch" aria-label="Show Windows notifications for background errors">
              <input
                type="checkbox"
                checked={backgroundNotificationsEnabled}
                onChange={(event) => setBackgroundNotificationsEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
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
        </div>
      </section>

      <section className="settings-section" id="dictation-preferences">
        <div className="settings-section-heading">
          <div className="settings-section-icon"><WandSparkles size={17} /></div>
          <div>
            <h2>Dictation preferences</h2>
            <p>Control how Vox cleans up and formats your dictated words.</p>
          </div>
        </div>
        <div className="settings-preference-list">
          <div className={`preference-row ${!isOnline ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><WandSparkles size={16} /></div>
            <div className="preference-copy">
              <strong>Transcript cleanup</strong>
              <span>Add punctuation, follow clear spoken corrections, and format clearly spoken lists. The finished text is sent to OpenAI for this step.</span>
            </div>
            <label className={`switch ${!isOnline ? 'switch-disabled' : ''}`} aria-label="Polish dictated text">
              <input
                type="checkbox"
                checked={transcriptCleanupEnabled}
                disabled={!isOnline}
                onChange={(event) => setTranscriptCleanupEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className={`preference-row context-default-row ${!isOnline || !transcriptCleanupEnabled ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><Gauge size={16} /></div>
            <div className="preference-copy">
              <strong>Cleanup effort</strong>
              <span>Control how much reasoning OpenAI uses for self-corrections, lists, and mode formatting. None is fastest; Low is balanced; Medium is most thorough.</span>
            </div>
            <select
              className="context-select"
              value={formattingEffort}
              disabled={!isOnline || !transcriptCleanupEnabled}
              onChange={(event) => setFormattingEffort(event.target.value as FormattingEffort)}
              aria-label="Choose transcript cleanup reasoning effort"
            >
              <option value="none">None (Fastest)</option>
              <option value="low">Low (Balanced)</option>
              <option value="medium">Medium (Thorough)</option>
            </select>
          </div>
          <div className={`preference-row ${!isOnline || !transcriptCleanupEnabled ? 'preference-row-disabled' : ''}`}>
            <div className="preference-icon"><AlignLeft size={16} /></div>
            <div className="preference-copy">
              <strong>Faithful mode</strong>
              <span>Keep recognized words and their order; add only basic punctuation. Requires transcript cleanup.</span>
            </div>
            <label className={`switch ${!isOnline || !transcriptCleanupEnabled ? 'switch-disabled' : ''}`} aria-label="Use faithful transcript mode">
              <input
                type="checkbox"
                checked={faithfulModeEnabled}
                disabled={!isOnline || !transcriptCleanupEnabled}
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
