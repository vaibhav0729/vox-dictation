import { AlertCircle, AlertTriangle, AudioLines, BarChart3, BookText, CheckCircle2, RefreshCw, Settings2, WifiOff, X } from 'lucide-react'
import type { ReactNode } from 'react'
import voxLogo from '../../assets/vox-logo.png'
import type { AppView, ThemeMode, ToastMessage } from '../../types'

const VIEW_LABELS: Record<AppView, string> = {
  dictation: 'Dictation',
  vocabulary: 'Personal vocabulary',
  usage: 'Usage',
  settings: 'Settings',
}

type AppShellProps = {
  currentView: AppView
  themeMode: ThemeMode
  isOnline: boolean
  isCheckingConnection: boolean
  onRecheckConnection: () => void
  quotaExhaustedMessage: string | null
  onDismissQuotaBanner: () => void
  toasts: ToastMessage[]
  onDismissToast: (id: string) => void
  onNavigate: (view: AppView) => void
  children: ReactNode
}

export default function AppShell({
  currentView,
  themeMode,
  isOnline,
  isCheckingConnection,
  onRecheckConnection,
  quotaExhaustedMessage,
  onDismissQuotaBanner,
  toasts,
  onDismissToast,
  onNavigate,
  children,
}: AppShellProps) {
  return (
    <div className="app-shell" data-theme={themeMode}>
      <aside className="sidebar" aria-label="Main navigation">
        <div className="sidebar-top">
          <div className="brand">
            <img className="brand-mark" src={voxLogo} alt="" />
            <span>Vox</span>
          </div>

          <div className="sidebar-label">Workspace</div>
          <nav className="sidebar-nav">
            <button
              className={`nav-item ${currentView === 'dictation' ? 'active' : ''}`}
              type="button"
              onClick={() => onNavigate('dictation')}
              aria-current={currentView === 'dictation' ? 'page' : undefined}
            >
              <AudioLines className="nav-symbol" size={18} strokeWidth={1.8} />
              <span>Dictation</span>
            </button>
            <button
              className={`nav-item ${currentView === 'vocabulary' ? 'active' : ''}`}
              type="button"
              onClick={() => onNavigate('vocabulary')}
              aria-current={currentView === 'vocabulary' ? 'page' : undefined}
            >
              <BookText className="nav-symbol" size={18} strokeWidth={1.8} />
              <span>Personal vocabulary</span>
            </button>
            <button
              className={`nav-item ${currentView === 'usage' ? 'active' : ''}`}
              type="button"
              onClick={() => onNavigate('usage')}
              aria-current={currentView === 'usage' ? 'page' : undefined}
            >
              <BarChart3 className="nav-symbol" size={18} strokeWidth={1.8} />
              <span>Usage</span>
            </button>
          </nav>
        </div>

        <div className="sidebar-bottom">
          <button
            className={`nav-item ${currentView === 'settings' ? 'active' : ''}`}
            type="button"
            onClick={() => onNavigate('settings')}
            aria-current={currentView === 'settings' ? 'page' : undefined}
          >
            <Settings2 className="nav-symbol" size={18} strokeWidth={1.8} />
            <span>Settings</span>
          </button>
          <div className="sidebar-footnote">Vox for Windows</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-heading">
            <span className="topbar-title">{VIEW_LABELS[currentView]}</span>
            <span className="topbar-context">{currentView === 'dictation' ? 'Voice workspace' : currentView === 'vocabulary' ? 'Your terms' : currentView === 'usage' ? 'Your activity' : 'Preferences'}</span>
          </div>
          {currentView === 'dictation' && (
            <div className="topbar-shortcut" aria-label="Global shortcut: Control Shift Space">
              <span>Global shortcut</span>
              <kbd>Ctrl</kbd>
              <kbd>Shift</kbd>
              <kbd>Space</kbd>
            </div>
          )}
        </header>

        {toasts.length > 0 && (
          <div className="toast-stack" role="region" aria-label="Notifications" aria-live="polite">
            {toasts.map((toast) => (
              <div key={toast.id} className={`toast-item toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
                <span className="toast-icon" aria-hidden="true">
                  {toast.kind === 'error'
                    ? <AlertCircle size={15} />
                    : toast.kind === 'warning'
                      ? <AlertTriangle size={15} />
                      : <CheckCircle2 size={15} />}
                </span>
                <span className="toast-text">{toast.message}</span>
                <button className="toast-close" type="button" onClick={() => onDismissToast(toast.id)} aria-label="Dismiss notification">
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {!isOnline && (
          <div className="offline-banner" role="alert">
            <div className="offline-banner-icon" aria-hidden="true">
              <WifiOff size={15} />
            </div>
            <div className="offline-banner-copy">
              <strong>You’re offline</strong>
              <span>Dictation, transcription, and API key verification are paused until you’re back online.</span>
            </div>
            <span className="offline-pill">OFFLINE</span>
            <button className="offline-retry" type="button" onClick={onRecheckConnection} disabled={isCheckingConnection}>
              <RefreshCw size={12} className={isCheckingConnection ? 'button-spinner' : ''} aria-hidden="true" />
              {isCheckingConnection ? 'Checking…' : 'Check again'}
            </button>
          </div>
        )}

        {quotaExhaustedMessage && (
          <div className="quota-banner" role="alert">
            <div className="quota-banner-icon" aria-hidden="true">
              <AlertTriangle size={15} />
            </div>
            <div className="quota-banner-copy">
              <strong>OpenAI quota reached</strong>
              <span>{quotaExhaustedMessage}</span>
            </div>
            <button className="offline-retry" type="button" onClick={() => onNavigate('settings')}>
              Open Settings
            </button>
            <button className="quota-dismiss" type="button" onClick={onDismissQuotaBanner} aria-label="Dismiss quota warning">
              <X size={14} />
            </button>
          </div>
        )}

        <div className="workspace">
          <div className={`workspace-page workspace-page-${currentView}`}>{children}</div>
          <footer className="app-footer">
            <span>Vox <span className="footer-separator">·</span> Experimental</span>
            <a href="https://github.com/vaibhav0729" target="_blank" rel="noreferrer">
              Built by vaibhav0729 <span aria-hidden="true">↗</span>
            </a>
          </footer>
        </div>
      </main>
    </div>
  )
}
