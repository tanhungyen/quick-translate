import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { languages } from './data'
import { t } from './i18n'
import type { Locale, GlossaryTerm } from './types'
import { MAX_LIBRARY_TERMS, parseTerms, termConflicts } from './domain/terminology'
import { exportTerms, importTerms } from './domain/libraryTransfer'
import { readTextFile, saveTextFile } from './infrastructure/documentFiles'
import { newId } from './utils'
export function TerminologyPanel({
  locale,
  terms,
  onChange,
}: {
  locale: Locale
  terms: GlossaryTerm[]
  onChange: (terms: GlossaryTerm[]) => void
}) {
  const [draft, setDraft] = useState(terms),
    [search, setSearch] = useState(''),
    [source, setSource] = useState(''),
    [target, setTarget] = useState(''),
    [bulk, setBulk] = useState<string | null>(null),
    [error, setError] = useState(false),
    [page, setPage] = useState(0)
  useEffect(() => setDraft(terms), [terms])
  const conflicts = termConflicts(draft),
    filtered = draft.filter(
      (t) =>
        (t.source + ' ' + t.target).toLocaleLowerCase().includes(search.toLocaleLowerCase()) &&
        (!source || t.sourceLanguage === source) &&
        (!target || t.targetLanguage === target),
    )
  function patch(id: string, value: Partial<GlossaryTerm>) {
    setDraft((rows) => rows.map((r) => (r.id === id ? { ...r, ...value } : r)))
    setError(false)
  }
  function apply(rows: unknown, confirm = false) {
    try {
      const next = parseTerms(rows)
      if (confirm && !window.confirm(t(locale, 'rulesReplace'))) return
      onChange(next)
      setDraft(next)
      setBulk(null)
      setError(false)
    } catch {
      setError(true)
    }
  }
  async function upload(file?: File) {
    if (!file) return
    try {
      const text = await readTextFile(file, 2 * 1024 * 1024),
        format = file.name.toLowerCase().endsWith('.csv')
          ? 'csv'
          : file.name.toLowerCase().endsWith('.json')
            ? 'json'
            : null
      if (!format) throw Error()
      apply(importTerms(text, format), true)
    } catch {
      setError(true)
    }
  }
  async function download(format: 'json' | 'csv') {
    try {
      await saveTextFile(exportTerms(draft, format), format, locale)
      setError(false)
    } catch {
      setError(true)
    }
  }
  const languageOptions = (all = true) => (
    <>
      {all && <option value="">{t(locale, 'historyAllLanguages')}</option>}
      {languages
        .filter((l) => l.code !== 'auto')
        .map((l) => (
          <option key={l.code} value={l.code}>
            {locale === 'vi' ? l.localName : l.name}
          </option>
        ))}
    </>
  )
  return (
    <aside className="rules-panel">
      <h2>{t(locale, 'rulesTitle')}</h2>
      <p>
        {draft.length} / {MAX_LIBRARY_TERMS}
      </p>
      <p className="file-hint">{t(locale, 'rulesAutoHint')}</p>
      <label>
        {t(locale, 'rulesSearch')}
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setPage(0)
          }}
        />
      </label>
      <div className="rules-filters">
        <label>
          {t(locale, 'sourceLanguage')}
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setPage(0)
            }}
          >
            {languageOptions()}
          </select>
        </label>
        <label>
          {t(locale, 'targetLanguage')}
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value)
              setPage(0)
            }}
          >
            {languageOptions()}
          </select>
        </label>
      </div>
      <div className="rules-toolbar">
        <button
          className="outline-button"
          disabled={draft.length >= MAX_LIBRARY_TERMS}
          onClick={() => {
            setDraft([...draft, { id: newId('term'), source: '', target: '', enabled: true }])
            setSearch('')
            setSource('')
            setTarget('')
            setPage(Math.floor(draft.length / 20))
          }}
        >
          <Plus size={14} />
          {t(locale, 'addTerm')}
        </button>
        <button className="translate-button" onClick={() => apply(draft)}>
          {t(locale, 'save')}
        </button>
      </div>
      {(error || !!conflicts.size) && (
        <p role="alert">{t(locale, conflicts.size ? 'rulesConflict' : 'rulesInvalid')}</p>
      )}
      {filtered.slice(page * 20, page * 20 + 20).map((term) => (
        <div key={term.id} className={'rules-entry' + (conflicts.has(term.id) ? ' conflict' : '')}>
          <div className="rules-pair">
            <label>
              {t(locale, 'sourceTerm')}
              <input
                maxLength={200}
                value={term.source}
                onChange={(e) => patch(term.id, { source: e.target.value })}
              />
            </label>
            <label>
              {t(locale, 'targetTerm')}
              <input
                maxLength={200}
                disabled={term.preserve}
                value={term.preserve ? term.source : term.target}
                onChange={(e) => patch(term.id, { target: e.target.value })}
              />
            </label>
          </div>
          <div className="rules-pair">
            <label>
              {t(locale, 'sourceLanguage')}
              <select
                value={term.sourceLanguage ?? ''}
                onChange={(e) => patch(term.id, { sourceLanguage: e.target.value })}
              >
                {languageOptions()}
              </select>
            </label>
            <label>
              {t(locale, 'targetLanguage')}
              <select
                value={term.targetLanguage ?? ''}
                onChange={(e) => patch(term.id, { targetLanguage: e.target.value })}
              >
                {languageOptions()}
              </select>
            </label>
          </div>
          <label>
            {t(locale, 'rulesNote')}
            <input
              value={term.note ?? ''}
              maxLength={500}
              onChange={(e) => patch(term.id, { note: e.target.value })}
            />
          </label>
          <div className="rules-toggles">
            <label>
              <input
                type="checkbox"
                checked={term.enabled !== false}
                onChange={(e) => patch(term.id, { enabled: e.target.checked })}
              />
              {t(locale, 'rulesEnabled')}
            </label>
            <label>
              <input
                type="checkbox"
                checked={!!term.preserve}
                onChange={(e) =>
                  patch(term.id, {
                    preserve: e.target.checked,
                    target: e.target.checked ? term.source : term.target,
                  })
                }
              />
              {t(locale, 'rulesPreserve')}
            </label>
            <button
              className="icon-button"
              aria-label={t(locale, 'delete')}
              onClick={() => setDraft((rows) => rows.filter((r) => r.id !== term.id))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      ))}
      <div className="rules-toolbar">
        <button className="text-button" disabled={!page} onClick={() => setPage((p) => p - 1)}>
          {t(locale, 'historyPrevious')}
        </button>
        <span>
          {page + 1} / {Math.max(1, Math.ceil(filtered.length / 20))}
        </span>
        <button
          className="text-button"
          disabled={(page + 1) * 20 >= filtered.length}
          onClick={() => setPage((p) => p + 1)}
        >
          {t(locale, 'historyNext')}
        </button>
      </div>
      <div className="rules-toolbar">
        <label className="outline-button file-picker">
          {t(locale, 'rulesImport')}
          <input
            type="file"
            accept=".json,.csv"
            onChange={(e) => {
              void upload(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        <button className="outline-button" onClick={() => void download('json')}>
          {t(locale, 'rulesExportJson')}
        </button>
        <button className="outline-button" onClick={() => void download('csv')}>
          {t(locale, 'rulesExportCsv')}
        </button>
        <button className="text-button" onClick={() => setBulk(JSON.stringify(draft, null, 2))}>
          {t(locale, 'rulesBulk')}
        </button>
      </div>
      <p className="file-hint">{t(locale, 'rulesTransferHint')}</p>
      {bulk !== null && (
        <div>
          <textarea
            aria-label={t(locale, 'rulesBulk')}
            maxLength={2 * 1024 * 1024}
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
          />
          <button
            className="translate-button"
            onClick={() => {
              try {
                apply(JSON.parse(bulk), true)
              } catch {
                setError(true)
              }
            }}
          >
            {t(locale, 'rulesApply')}
          </button>
          <button className="text-button" onClick={() => setBulk(null)}>
            {t(locale, 'cancel')}
          </button>
        </div>
      )}
    </aside>
  )
}
