import { useEffect, useRef, useState } from 'react'
import {
  Clock3,
  Copy,
  Download,
  History,
  LockKeyhole,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  UnlockKeyhole,
} from 'lucide-react'
import {
  defaultHistoryQuery,
  historyItemSchema,
  type HistoryPage,
  type HistoryQuery,
  type HistoryStatus,
} from './domain/history'
import {
  deleteLegacy,
  fingerprint,
  historyPort,
  historySupported,
  legacyRaw,
  subscribeHistory,
} from './infrastructure/history'
import { getLanguage, t, type CopyKey } from './i18n'
import { storage } from './storage'
import type { HistoryItem, Locale } from './types'
import './history.css'
const emptyPage: HistoryPage = { items: [], total: 0, page: 0, styles: [], languages: [] }
export function HistoryView({
  locale,
  privateMode,
  onOpen,
  onCopy,
  onCleared,
}: {
  locale: Locale
  privateMode: boolean
  onOpen: (item: HistoryItem) => void
  onCopy: (text: string) => void
  onCleared?: () => void
}) {
  const supported = historySupported()
  const [status, setStatus] = useState<HistoryStatus>()
  const [page, setPage] = useState(emptyPage)
  const [query, setQuery] = useState<HistoryQuery>(defaultHistoryQuery)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(supported)
  const [notice, setNotice] = useState<{ key: CopyKey; count?: number; error?: boolean }>()
  const [revision, refresh] = useState(0)
  const [legacy, setLegacy] = useState(legacyRaw)
  const [kept, setKept] = useState(false)
  const [verified, setVerified] = useState<number>()
  const [dates, setDates] = useState({ from: '', to: '' })
  const [showDates, setShowDates] = useState(false)
  const latest = useRef(0)
  useEffect(() => {
    const id = window.setTimeout(() => setQuery((q) => ({ ...q, text: search, page: 0 })), 250)
    return () => window.clearTimeout(id)
  }, [search])
  useEffect(() => {
    if (!supported) return
    const seq = ++latest.current
    let dead = false
    setLoading(true)
    void historyPort
      .status(privateMode)
      .then(async (s) => {
        if (dead) return
        setStatus(s)
        if (s.locked) {
          setPage(emptyPage)
          return
        }
        const p = await historyPort.query(query)
        if (!dead && seq === latest.current) setPage(p)
      })
      .catch((error: unknown) => {
        if (!dead) {
          setPage(emptyPage)
          setNotice({ key: errorKey(error), error: true })
        }
      })
      .finally(() => {
        if (!dead && seq === latest.current) setLoading(false)
      })
    return () => {
      dead = true
    }
  }, [supported, query, revision, privateMode])
  useEffect(() => {
    if (!supported) return
    let disposed = false
    let stop: (() => void) | undefined
    void subscribeHistory(() => refresh((r) => r + 1))
      .then((off) => {
        if (disposed) off()
        else stop = off
      })
      .catch(() => {})
    return () => {
      disposed = true
      stop?.()
    }
  }, [supported])
  useEffect(() => {
    const update = () => {
      setLegacy(legacyRaw())
      refresh((r) => r + 1)
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  function errorKey(error: unknown): CopyKey {
    const keys: CopyKey[] = [
      'historyStore',
      'historyVault',
      'historyInvalid',
      'historyPrivate',
      'historyLocked',
      'historyPassword',
      'historyBusy',
      'historyLegacyChanged',
      'historyLegacyMalformed',
      'saveError',
    ]
    return typeof error === 'string' && keys.includes(error as CopyKey)
      ? (error as CopyKey)
      : 'historyStore'
  }
  async function run(work: () => Promise<unknown>, done?: CopyKey) {
    if (busy) return
    setBusy(true)
    setNotice(undefined)
    try {
      await work()
      if (done) setNotice({ key: done })
      refresh((r) => r + 1)
    } catch (error) {
      setNotice({ key: errorKey(error), error: true })
    } finally {
      setBusy(false)
    }
  }
  function patch(next: Partial<HistoryQuery>) {
    setQuery((q) => ({ ...q, ...next, page: 0 }))
  }
  async function migrate() {
    if (legacy === null || legacyRaw() !== legacy) throw 'historyLegacyChanged'
    let rows: unknown
    try {
      rows = JSON.parse(legacy)
    } catch {
      throw 'historyLegacyMalformed'
    }
    if (
      !Array.isArray(rows) ||
      rows.length > 100 ||
      !rows.every((row) => historyItemSchema.safeParse(row).success)
    )
      throw 'historyLegacyMalformed'
    const raw = legacy
    const hash = await fingerprint(raw)
    const reply = await historyPort.migrate(raw)
    if (!reply.verified || reply.fingerprint !== hash || reply.count !== rows.length)
      throw 'historyStore'
    if (legacyRaw() !== raw) throw 'historyLegacyChanged'
    setVerified(reply.count)
    setNotice({ key: 'historyLegacyMigrated', count: reply.count })
  }
  function removeOld(id?: string) {
    if (!window.confirm(t(locale, id ? 'historyDeleteConfirm' : 'historyLegacyDeleteConfirm')))
      return
    try {
      if (legacy === null || legacyRaw() !== legacy) throw 'historyLegacyChanged'
      if (id) {
        storage.deleteHistory(id)
      } else deleteLegacy(legacy)
      setLegacy(legacyRaw())
      onCleared?.()
    } catch (e) {
      setNotice({ key: errorKey(e), error: true })
    }
  }
  const old = legacy === null ? [] : storage.history().slice(0, 30)
  const select = (
    key: 'sourceLanguage' | 'targetLanguage' | 'styleName' | 'inputType',
    title: CopyKey,
    values: readonly string[],
    label?: (s: string) => string,
  ) => (
    <label className="history-field">
      <span>{t(locale, title)}</span>
      <select
        aria-label={t(locale, title)}
        value={query[key]}
        onChange={(e) => patch({ [key]: e.target.value })}
      >
        <option value="">
          {t(
            locale,
            key === 'styleName'
              ? 'historyAllStyles'
              : key === 'inputType'
                ? 'historyAllTypes'
                : 'historyAllLanguages',
          )}
        </option>
        {values.map((v) => (
          <option key={v} value={v}>
            {label ? label(v) : v}
          </option>
        ))}
      </select>
    </label>
  )
  const rows = (items: HistoryItem[], oldRows = false) => (
    <div className="history-list">
      {items.map((item) => (
        <article className="history-row history-entry" key={item.id}>
          <div className="history-entry-main">
            <div className="history-row-meta">
              <span>
                {getLanguage(
                  item.sourceLanguage === 'auto'
                    ? item.detectedSourceLanguage
                    : item.sourceLanguage,
                  locale,
                )}{' '}
                → {getLanguage(item.targetLanguage, locale)}
              </span>
              <time dateTime={item.createdAt}>
                {new Date(item.createdAt).toLocaleString(locale)}
              </time>
              <span>
                {t(
                  locale,
                  (
                    {
                      text: 'historyText',
                      image: 'historyImage',
                      screen: 'historyScreen',
                      file: 'historyFile',
                    } as const
                  )[item.inputType] ?? 'historyText',
                )}
              </span>
              <span className="history-style">{item.styleName}</span>
            </div>
            <button
              className="history-source"
              title={t(locale, 'historyOpen')}
              onClick={() => onOpen(item)}
            >
              {item.sourceContent}
            </button>
            <p className="history-result">{item.translation}</p>
          </div>
          <div className="history-row-actions">
            {!oldRows && (
              <button
                className={'icon-button ' + (item.isFavorite ? 'history-starred' : '')}
                aria-pressed={item.isFavorite}
                aria-label={t(locale, item.isFavorite ? 'historyUnfavorite' : 'historyFavorite')}
                disabled={busy || privateMode}
                onClick={() => void run(() => historyPort.favorite(item.id, !item.isFavorite))}
              >
                <Star size={17} fill={item.isFavorite ? 'currentColor' : 'none'} />
              </button>
            )}
            <button
              className="icon-button"
              aria-label={t(locale, 'copy')}
              onClick={() => onCopy(item.translation)}
            >
              <Copy size={16} />
            </button>
            <button
              className="icon-button danger-hover"
              aria-label={t(locale, 'delete')}
              disabled={busy}
              onClick={() =>
                oldRows
                  ? removeOld(item.id)
                  : window.confirm(t(locale, 'historyDeleteConfirm')) &&
                    void run(async () => {
                      await historyPort.remove({ id: item.id })
                      onCleared?.()
                    }, 'historyDeletedDone')
              }
            >
              <Trash2 size={16} />
            </button>
          </div>
        </article>
      ))}
    </div>
  )
  return (
    <div className="subpage history-workspace">
      <header className="page-heading">
        <div>
          <h1>{t(locale, 'history')}</h1>
          <p>{t(locale, 'historySubtitle')}</p>
        </div>
        {supported && (
          <span className="history-badge">
            <ShieldCheck size={15} />
            {t(locale, 'historyEncrypted')}
          </span>
        )}
      </header>
      {notice && (
        <div
          className={'history-notice ' + (notice.error ? 'history-notice-error' : '')}
          role={notice.error ? 'alert' : 'status'}
        >
          {t(locale, notice.key, { count: notice.count })}
        </div>
      )}
      {supported ? (
        <section className="history-preferences">
          <div className="history-consent">
            <div>
              <strong>{t(locale, 'historyEnable')}</strong>
              <p>{t(locale, 'historyEnableHint')}</p>
            </div>
            <input
              type="checkbox"
              role="switch"
              aria-label={t(locale, 'historyEnable')}
              checked={status?.enabled ?? false}
              disabled={busy || !status || status.locked || (privateMode && !status.enabled)}
              onChange={(e) => {
                const enabled = e.target.checked
                void run(async () => {
                  setStatus(
                    await historyPort.configure(
                      enabled,
                      status?.retentionDays ?? null,
                      privateMode,
                    ),
                  )
                })
              }}
            />
          </div>
          <div className="history-settings-line">
            <label className="history-field">
              <span>{t(locale, 'historyRetention')}</span>
              <select
                disabled={busy || !status || status.locked || privateMode || !status.enabled}
                value={status?.retentionDays ?? ''}
                onChange={(e) => {
                  if (window.confirm(t(locale, 'historyRetentionHint')))
                    void run(async () => {
                      setStatus(
                        await historyPort.configure(
                          status?.enabled ?? false,
                          e.target.value ? Number(e.target.value) : null,
                          privateMode,
                        ),
                      )
                    })
                }}
              >
                <option value="">{t(locale, 'historyForever')}</option>
                {[1, 7, 30, 90].map((n) => (
                  <option value={n} key={n}>
                    {t(locale, 'historyDays', { count: n })}
                  </option>
                ))}
              </select>
            </label>
            <div className="history-actions">
              {status?.hasPassword && !status.locked && (
                <button
                  className="outline-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await historyPort.lock()
                      onCleared?.()
                    })
                  }
                >
                  <LockKeyhole size={15} />
                  {t(locale, 'historyLock')}
                </button>
              )}
              {status && !status.locked && (
                <button
                  className="text-button"
                  disabled={busy || (!status.enabled && !status.count) || privateMode}
                  onClick={() => void run(() => historyPort.password(locale, false))}
                >
                  {t(locale, status.hasPassword ? 'historyPasswordChange' : 'historyPasswordSet')}
                </button>
              )}
              {status?.hasPassword && !status.locked && (
                <button
                  className="text-button"
                  disabled={busy || privateMode}
                  onClick={() =>
                    window.confirm(t(locale, 'historyPasswordRemoveConfirm')) &&
                    void run(() => historyPort.password(locale, true))
                  }
                >
                  {t(locale, 'historyPasswordRemove')}
                </button>
              )}
            </div>
          </div>
          <p className="history-status">
            {t(
              locale,
              privateMode
                ? 'historyPrivate'
                : status?.enabled
                  ? 'historyActive'
                  : 'historyDisabled',
            )}
          </p>
        </section>
      ) : (
        <p className="history-notice">{t(locale, 'historyUnavailable')}</p>
      )}
      {supported &&
        (status?.locked ? (
          <section className="empty-card history-empty">
            <LockKeyhole size={32} />
            <h2>{t(locale, 'historyLocked')}</h2>
            <p>{t(locale, 'historyLockedHint')}</p>
            <button
              className="translate-button"
              disabled={busy}
              onClick={() => void run(() => historyPort.unlock(locale))}
            >
              <UnlockKeyhole size={16} />
              {t(locale, 'historyUnlock')}
            </button>
          </section>
        ) : (
          <>
            <section className="history-tools" aria-label={t(locale, 'historyFilter')}>
              <label className="history-search">
                <Search size={17} />
                <input
                  type="search"
                  aria-label={t(locale, 'historySearch')}
                  placeholder={t(locale, 'historySearch')}
                  value={search}
                  maxLength={200}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <div className="history-filters">
                {select('sourceLanguage', 'historySource', page.languages, (c) =>
                  getLanguage(c, locale),
                )}
                {select(
                  'targetLanguage',
                  'historyTarget',
                  page.languages.filter((c) => c !== 'auto'),
                  (c) => getLanguage(c, locale),
                )}
                {select('inputType', 'historyAllTypes', ['text', 'image', 'screen', 'file'], (c) =>
                  t(
                    locale,
                    (
                      {
                        text: 'historyText',
                        image: 'historyImage',
                        screen: 'historyScreen',
                        file: 'historyFile',
                      } as const
                    )[c as 'text'],
                  ),
                )}
                {select('styleName', 'style', page.styles)}
                <label className="history-favorite-filter">
                  <input
                    type="checkbox"
                    checked={query.favoritesOnly}
                    onChange={(e) => patch({ favoritesOnly: e.target.checked })}
                  />
                  <Star size={15} />
                  {t(locale, 'historyFavorites')}
                </label>
                <button
                  className="text-button"
                  onClick={() => {
                    setSearch('')
                    setQuery({ ...defaultHistoryQuery })
                  }}
                >
                  {t(locale, 'historyReset')}
                </button>
              </div>
            </section>
            <div className="history-results-bar">
              <strong>{t(locale, 'historyCount', { count: page.total })}</strong>
              <div className="history-actions">
                <button
                  className="outline-button"
                  disabled={busy || loading || page.total === 0}
                  onClick={() =>
                    window.confirm(t(locale, 'historyExportConfirm')) &&
                    void run(async () => {
                      const reply = await historyPort.export(query, locale)
                      if (!reply.cancelled)
                        setNotice({ key: 'historyExported', count: reply.exported })
                    })
                  }
                >
                  <Download size={15} />
                  {t(locale, 'historyExport')}
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  aria-expanded={showDates}
                  onClick={() => setShowDates((v) => !v)}
                >
                  {t(locale, 'historyDateDelete')}
                </button>
                <button
                  className="danger-button"
                  disabled={busy || !status?.count}
                  onClick={() =>
                    window.confirm(t(locale, 'historyClearConfirm')) &&
                    void run(async () => {
                      await historyPort.remove({ all: true })
                      onCleared?.()
                    }, 'historyDeletedDone')
                  }
                >
                  <Trash2 size={15} />
                  {t(locale, 'clearAll')}
                </button>
              </div>
            </div>
            {showDates && (
              <div className="history-date-range">
                <label className="history-field">
                  <span>{t(locale, 'historyFrom')}</span>
                  <input
                    aria-label={t(locale, 'historyFrom')}
                    type="date"
                    value={dates.from}
                    onChange={(e) => setDates((d) => ({ ...d, from: e.target.value }))}
                  />
                </label>
                <label className="history-field">
                  <span>{t(locale, 'historyTo')}</span>
                  <input
                    aria-label={t(locale, 'historyTo')}
                    type="date"
                    value={dates.to}
                    onChange={(e) => setDates((d) => ({ ...d, to: e.target.value }))}
                  />
                </label>
                <button
                  className="danger-button"
                  disabled={
                    busy ||
                    (!dates.from && !dates.to) ||
                    (!!dates.from && !!dates.to && dates.from > dates.to)
                  }
                  onClick={() =>
                    window.confirm(t(locale, 'historyDateConfirm')) &&
                    void run(async () => {
                      await historyPort.remove({
                        ...(dates.from ? { from: dates.from } : {}),
                        ...(dates.to ? { to: dates.to } : {}),
                      })
                      onCleared?.()
                    }, 'historyDeletedDone')
                  }
                >
                  {t(locale, 'historyDateDelete')}
                </button>
              </div>
            )}
            {loading ? (
              <div className="history-loading" role="status">
                {t(locale, 'historyLoading')}
              </div>
            ) : page.items.length ? (
              rows(page.items)
            ) : (
              <div className="empty-card history-empty">
                <History size={30} />
                <h2>
                  {t(
                    locale,
                    page.total
                      ? 'historyNoMatches'
                      : query.text ||
                          query.favoritesOnly ||
                          query.styleName ||
                          query.inputType ||
                          query.sourceLanguage ||
                          query.targetLanguage
                        ? 'historyNoMatches'
                        : 'historyEmpty',
                  )}
                </h2>
              </div>
            )}
            {(page.total > 20 || query.page > 0) && (
              <nav className="history-pagination" aria-label={t(locale, 'history')}>
                <button
                  className="outline-button"
                  disabled={busy || loading || query.page === 0}
                  onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}
                >
                  {t(locale, 'historyPrevious')}
                </button>
                <span>{t(locale, 'historyPage', { count: query.page + 1 })}</span>
                <button
                  className="outline-button"
                  disabled={busy || loading || (query.page + 1) * 20 >= page.total}
                  onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}
                >
                  {t(locale, 'historyNext')}
                </button>
              </nav>
            )}
          </>
        ))}
      {legacy !== null && !status?.locked && (
        <section className="history-legacy">
          <div className="history-legacy-heading">
            <Clock3 size={20} />
            <div>
              <h2>{t(locale, 'historyLegacy')}</h2>
              <p>{t(locale, 'historyLegacyHint')}</p>
            </div>
          </div>
          {!kept && (
            <div className="history-actions">
              <button className="outline-button" onClick={() => setKept(true)}>
                {t(locale, 'historyLegacyKeep')}
              </button>
              <button
                className="outline-button"
                disabled={busy || !supported || !status?.enabled || status.locked || privateMode}
                onClick={() => void run(migrate)}
              >
                {t(locale, 'historyLegacyMigrate')}
              </button>
              <button className="danger-button" disabled={busy} onClick={() => removeOld()}>
                {t(locale, 'historyLegacyDelete')}
              </button>
              {!supported && old.length > 0 && (
                <button className="danger-button" onClick={() => removeOld()}>
                  {t(locale, 'clearAll')}
                </button>
              )}
            </div>
          )}
          {verified !== undefined && (
            <p role="status">{t(locale, 'historyLegacyMigrated', { count: verified })}</p>
          )}
          {old.length ? (
            rows(old, true)
          ) : (
            <p>{t(locale, legacy.trim() === '[]' ? 'noHistory' : 'historyLegacyMalformed')}</p>
          )}
        </section>
      )}
      {!supported && legacy === null && (
        <div className="empty-card">
          <Clock3 size={28} />
          <strong>{t(locale, 'noHistory')}</strong>
        </div>
      )}
    </div>
  )
}
