import { useEffect, useRef, useState } from 'react'
import { AudioLines, BarChart3, ChevronDown, Clock3, FileText, Trash2 } from 'lucide-react'
import type { AppUsageItem, UsageData } from '../types'

type UsageRange = '7d' | '30d' | 'year' | 'all'
type ActivityBucket = { key: string; label: string; title: string; durationMs: number }

const SESSION_PAGE_SIZE = 20

function formatDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.round(durationMs / 1000))
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return minutes > 0 ? `${minutes}m ${remainingSeconds}s` : `${remainingSeconds}s`
}

type UsagePageProps = {
  usageData: UsageData
  usageError: string | null
  appUsage: AppUsageItem[]
  onSetAppAttributionEnabled: (enabled: boolean) => void
  onClearUsageData: () => void
}

function SessionOutcome({ outcome }: { outcome: UsageData['sessions'][number]['outcome'] }) {
  const label = outcome === 'inserted'
    ? 'Added'
    : outcome === 'copied'
      ? 'Copied'
      : outcome === 'insertion_failed'
        ? 'Not inserted'
        : outcome === 'transcription_failed'
          ? 'Transcription failed'
          : 'Failed'

  return <span className={`usage-outcome ${outcome}`}>{label}</span>
}

export default function UsagePage({
  usageData,
  usageError,
  appUsage,
  onSetAppAttributionEnabled,
  onClearUsageData,
}: UsagePageProps) {
  const [range, setRange] = useState<UsageRange>('7d')
  const [visibleSessionCount, setVisibleSessionCount] = useState(SESSION_PAGE_SIZE)
  const allTimeChartRef = useRef<HTMLDivElement>(null)
  const now = new Date()
  const rangeStart = new Date(now)
  rangeStart.setHours(0, 0, 0, 0)
  if (range === '7d') rangeStart.setDate(rangeStart.getDate() - 6)
  if (range === '30d') rangeStart.setDate(rangeStart.getDate() - 29)
  if (range === 'year') rangeStart.setMonth(0, 1)
  const nextYear = new Date(now.getFullYear() + 1, 0, 1).getTime()
  const rangedSessions = usageData.sessions.filter((session) => (
    range === 'all'
      || (range === 'year'
        ? session.timestampMs >= rangeStart.getTime() && session.timestampMs < nextYear
        : session.timestampMs >= rangeStart.getTime())
  ))
  const rangedAudioMs = rangedSessions.reduce((total, session) => total + session.durationMs, 0)
  const rangedWords = rangedSessions.reduce((total, session) => total + session.wordsEstimate, 0)

  const activityBuckets: ActivityBucket[] = range === 'all' || range === 'year'
    ? (() => {
      const firstSession = usageData.sessions.reduce<number | null>(
        (earliest, session) => earliest === null ? session.timestampMs : Math.min(earliest, session.timestampMs),
        null,
      )
      const firstMonth = range === 'year'
        ? new Date(now.getFullYear(), 0, 1)
        : firstSession === null ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(firstSession)
      const cursor = new Date(firstMonth.getFullYear(), firstMonth.getMonth(), 1)
      const buckets: ActivityBucket[] = []
      while (cursor <= now) {
        const nextMonth = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
        const durationMs = rangedSessions
          .filter((session) => session.timestampMs >= cursor.getTime() && session.timestampMs < nextMonth.getTime())
          .reduce((total, session) => total + session.durationMs, 0)
        buckets.push({
          key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
          label: cursor.toLocaleDateString(undefined, { month: 'short', ...(range === 'all' ? { year: '2-digit' as const } : {}) }),
          title: cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
          durationMs,
        })
        cursor.setMonth(cursor.getMonth() + 1)
      }
      return buckets
    })()
    : Array.from({ length: range === '7d' ? 7 : 30 }, (_, index) => {
      const date = new Date(rangeStart)
      date.setDate(rangeStart.getDate() + index)
      const nextDate = new Date(date)
      nextDate.setDate(nextDate.getDate() + 1)
      const durationMs = rangedSessions
        .filter((session) => session.timestampMs >= date.getTime() && session.timestampMs < nextDate.getTime())
        .reduce((total, session) => total + session.durationMs, 0)
      const label = range === '7d'
        ? date.toLocaleDateString(undefined, { weekday: 'short' })
        : (index === 0 || index === 29 || date.getDate() % 5 === 0 ? String(date.getDate()) : '')
      return {
        key: date.toISOString(),
        label,
        title: date.toLocaleDateString(undefined, { dateStyle: 'medium' }),
        durationMs,
      }
    })

  const maxBucketDuration = Math.max(1, ...activityBuckets.map((bucket) => bucket.durationMs))
  const rangeLabel = range === '7d' ? 'last 7 days' : range === '30d' ? 'last 30 days' : range === 'year' ? 'this year' : 'all time'

  useEffect(() => {
    if (range === 'all' && allTimeChartRef.current) {
      allTimeChartRef.current.scrollLeft = allTimeChartRef.current.scrollWidth
    }
  }, [range, activityBuckets.length])

  const orderedSessions = [...usageData.sessions].reverse()
  const effectiveVisibleCount = orderedSessions.length === 0 ? SESSION_PAGE_SIZE : visibleSessionCount
  const visibleSessions = orderedSessions.slice(0, effectiveVisibleCount)
  const hasMoreSessions = effectiveVisibleCount < orderedSessions.length

  return (
    <div className="usage-page">
      <div className="page-heading usage-page-heading">
        <div>
          <h1>Your activity</h1>
          <p>A local overview of your dictation activity. Vox does not store transcript history.</p>
        </div>
      </div>

      {usageError && <div className="inline-message error-message" role="alert">{usageError}</div>}

      <section className="usage-metrics" aria-label="Usage summary">
        <article className="usage-metric-card">
          <span className="usage-metric-icon"><AudioLines size={17} /></span>
          <span className="usage-metric-label">Audio captured</span>
          <strong>{(rangedAudioMs / 60_000).toFixed(1)} <small>min</small></strong>
          <span className="usage-metric-note">For the {rangeLabel}</span>
        </article>
        <article className="usage-metric-card">
          <span className="usage-metric-icon"><Clock3 size={17} /></span>
          <span className="usage-metric-label">Sessions</span>
          <strong>{rangedSessions.length.toLocaleString()}</strong>
          <span className="usage-metric-note">For the {rangeLabel}</span>
        </article>
        <article className="usage-metric-card">
          <span className="usage-metric-icon"><FileText size={17} /></span>
          <span className="usage-metric-label">Words transcribed</span>
          <strong>{rangedWords.toLocaleString()}</strong>
          <span className="usage-metric-note">For the {rangeLabel}</span>
        </article>
      </section>

      <div className="usage-main-grid">
        <section className="usage-panel usage-weekly">
          <div className="usage-panel-heading">
            <div>
              <h2>Dictation activity</h2>
              <p>{range === 'all' ? 'Monthly audio captured across your history' : range === 'year' ? 'Monthly audio captured this year' : `Daily audio captured over the ${rangeLabel}`}</p>
            </div>
            <div className="usage-range-switch" role="group" aria-label="Usage time range">
              {([['7d', '7 days'], ['30d', '30 days'], ['year', 'This year'], ['all', 'All time']] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="usage-chart-scroll" ref={allTimeChartRef}>
            <div
              className="usage-chart"
              role="img"
              aria-label={`Audio captured for the ${rangeLabel}`}
              style={{ gridTemplateColumns: `repeat(${activityBuckets.length}, minmax(24px, 1fr))`, minWidth: `max(100%, ${activityBuckets.length * 34}px)` }}
            >
              {activityBuckets.map((bucket) => (
                <div className="usage-day" key={bucket.key} title={bucket.title}>
                  <span className="usage-day-value">{bucket.durationMs ? formatDuration(bucket.durationMs) : '—'}</span>
                  <div className="usage-bar-track">
                    <span style={{ height: `${bucket.durationMs ? Math.max(5, (bucket.durationMs / maxBucketDuration) * 100) : 2}%` }} />
                  </div>
                  <span className="usage-day-label">{bucket.label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="usage-panel usage-apps">
          <div className="usage-panel-heading">
            <div>
              <h2>Apps</h2>
              <p>Where shortcut dictation happens</p>
            </div>
          </div>
          <div className="switch-row usage-app-toggle">
            <span>Enable app breakdown</span>
            <label className="switch" aria-label="Enable app breakdown">
              <input
                type="checkbox"
                checked={usageData.appAttributionEnabled}
                onChange={(event) => onSetAppAttributionEnabled(event.target.checked)}
              />
              <span className="switch-track" />
            </label>
          </div>
          <p className="usage-privacy-note">
            When enabled, Vox saves the foreground app name and its local icon for shortcut dictations. It never saves window titles or tracks apps outside a dictation session.
          </p>
          {usageData.appAttributionEnabled && (
            appUsage.length ? (
              <div className="app-usage-list">
                {appUsage.slice(0, 6).map((item) => (
                  <div className="app-usage-row" key={item.name}>
                    <div className="app-usage-copy">
                      <span className="app-usage-icon" aria-hidden="true">
                        {item.icon ? <img src={item.icon} alt="" /> : <span>{item.name.slice(0, 1).toUpperCase()}</span>}
                      </span>
                      <span className="app-usage-label">
                        <strong>{item.name}</strong>
                        <span>{item.sessions} {item.sessions === 1 ? 'session' : 'sessions'}</span>
                      </span>
                    </div>
                    <div className="app-usage-meter">
                      <span style={{ width: `${Math.max(4, (item.durationMs / Math.max(1, appUsage[0].durationMs)) * 100)}%` }} />
                    </div>
                    <span className="app-usage-time">{formatDuration(item.durationMs)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="usage-empty-state">Your app breakdown will appear after a shortcut dictation.</div>
            )
          )}
        </section>
      </div>

      <section className="usage-panel usage-history">
        <div className="usage-panel-heading usage-history-heading">
          <div>
            <h2>Recent sessions</h2>
            <p>Session timing and outcome. Transcript content is not retained here.</p>
          </div>
          <button className="secondary-button clear-history-button" type="button" onClick={onClearUsageData} disabled={!usageData.sessions.length}>
            <Trash2 size={14} /> Clear history
          </button>
        </div>
        {usageData.sessions.length ? (
          <>
            <div className="usage-session-list">
              {visibleSessions.map((session) => (
                <div className="usage-session-row" key={session.id}>
                  <div className="usage-session-mark"><AudioLines size={15} /></div>
                  <div className="usage-session-main">
                    <strong>{usageData.appAttributionEnabled && session.appName ? session.appName : 'Dictation session'}</strong>
                    <span>{new Date(session.timestampMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    {session.detail && <span className="usage-session-detail">{session.detail}</span>}
                  </div>
                  <span className="usage-session-duration">{formatDuration(session.durationMs)}</span>
                  <SessionOutcome outcome={session.outcome} />
                </div>
              ))}
            </div>
            <div className="usage-history-footer">
              <span>Showing {visibleSessions.length} of {orderedSessions.length} sessions</span>
              {hasMoreSessions && (
                <button className="secondary-button load-more-sessions" type="button" onClick={() => setVisibleSessionCount((count) => count + SESSION_PAGE_SIZE)}>
                  <ChevronDown size={14} /> Load 20 more
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="usage-empty-state usage-history-empty">
            <BarChart3 size={20} />
            <span>Your dictation sessions will appear here.</span>
          </div>
        )}
      </section>
    </div>
  )
}
