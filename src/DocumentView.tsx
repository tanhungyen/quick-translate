import { TranslationControls } from './TranslationControls'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowRight, Upload, Download } from 'lucide-react'
import { DocumentJob } from './application/documentJob'
import type { TranslationContext } from './application/translationOrchestrator'
import { parseDocument, DocumentError } from './domain/documents'
import { readTextFile, saveTextFile } from './infrastructure/documentFiles'
import { ruleWarnings } from './domain/terminology'
import { LanguageSelector } from './LanguageSelector'
import { t, type CopyKey } from './i18n'
import type { AppSettings, TranslationStyle } from './types'
import './files.css'
export function DocumentView({
  context,
  styles,
  onUpdate,
}: {
  context: TranslationContext & { settings: AppSettings }
  styles: TranslationStyle[]
  onUpdate: (patch: Partial<AppSettings>) => void
}) {
  const { locale } = context.settings
  const [job, setJob] = useState<DocumentJob | null>(null),
    [notice, setNotice] = useState<CopyKey | null>(null),
    [reading, setReading] = useState(false)
  const revision = useRef(0),
    current = useRef(job)
  current.current = job
  useEffect(
    () => () => {
      revision.current++
      current.current?.cancel()
    },
    [],
  )
  async function open(file?: File) {
    if (!file) return
    if (job && !window.confirm(t(locale, 'fileReplace'))) return
    const id = ++revision.current
    job?.cancel()
    setReading(true)
    setNotice(null)
    try {
      const text = await readTextFile(file)
      if (id !== revision.current) return
      const parsed = parseDocument(file.name, text)
      setJob(new DocumentJob(parsed))
    } catch (e) {
      if (id === revision.current)
        setNotice(
          e instanceof DocumentError
            ? e.code
            : e instanceof Error && e.message === 'fileLarge'
              ? 'fileLarge'
              : 'fileInvalid',
        )
    } finally {
      if (id === revision.current) setReading(false)
    }
  }
  const fileImport = (
    <section
      className={'file-import' + (job ? ' file-import-loaded' : '')}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (e.dataTransfer.files.length === 1) void open(e.dataTransfer.files[0])
        else setNotice('fileInvalid')
      }}
    >
      <Upload size={24} />
      <span>{t(locale, 'fileDrop')}</span>
      <label className="outline-button file-picker">
        {t(locale, 'fileOpen')}
        <input
          type="file"
          accept=".txt,.md,.srt,.vtt"
          disabled={reading}
          onChange={(e) => {
            void open(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
    </section>
  )
  return (
    <div className="subpage file-view">
      <section className="page-heading compact">
        <div>
          <h1>{t(locale, 'filesTitle')}</h1>
        </div>
      </section>
      {!job && (
        <section className="file-empty-studio">
          <DocumentLanguages settings={context.settings} onUpdate={onUpdate} disabled={reading} />
          <div className="file-empty-import">{fileImport}</div>
          <div className="translation-toolbar">
            <TranslationControls
              settings={context.settings}
              styles={styles}
              styleId={context.style.id}
              onUpdate={onUpdate}
              disabled={reading}
            />
          </div>
        </section>
      )}
      {notice && <p role="alert">{t(locale, notice)}</p>}
      {job && (
        <DocumentEditor
          key={job.document.name + revision.current}
          job={job}
          fileImport={fileImport}
          context={context}
          styles={styles}
          onUpdate={onUpdate}
        />
      )}
    </div>
  )
}
function DocumentEditor({
  job,
  fileImport,
  context,
  styles,
  onUpdate,
}: {
  job: DocumentJob
  fileImport: ReactNode
  context: TranslationContext & { settings: AppSettings }
  styles: TranslationStyle[]
  onUpdate: (patch: Partial<AppSettings>) => void
}) {
  const state = useSyncExternalStore(job.subscribe, job.getSnapshot),
    { locale } = context.settings
  const [extra, setExtra] = useState(''),
    [width, setWidth] = useState(0),
    [reviewLimit, setReviewLimit] = useState(3),
    [page, setPage] = useState(0),
    [notice, setNotice] = useState<CopyKey | null>(null),
    [frozen, setFrozen] = useState<TranslationContext | null>(null)
  const active = frozen ?? context,
    working = state.running || state.reviewing,
    done = state.rows.filter((r) => r.status === 'done').length
  const warnings = ruleWarnings(active.style, active.glossary)
  async function start(index?: number) {
    setNotice(null)
    try {
      if (!frozen) setFrozen(structuredClone(context))
      await job.run(context, extra, index)
    } catch {
      setNotice('invalidRequest')
    }
  }
  async function save() {
    try {
      const result = await saveTextFile(job.export(width), job.document.format, locale)
      if (result.saved) setNotice('fileSaved')
    } catch (e) {
      setNotice(e instanceof DocumentError ? e.code : 'fileSaveError')
    }
  }
  const subtitle = job.document.format === 'srt' || job.document.format === 'vtt'
  return (
    <>
      <section className="file-options">
        <DocumentLanguages
          settings={{ ...context.settings, ...active.settings }}
          onUpdate={onUpdate}
          disabled={!!frozen || working}
        />
        <h2>{job.document.name}</h2>
        <details className="file-advanced">
          <summary>{t(locale, 'fileOptions')}</summary>
          <label>
            {t(locale, 'fileContext')}
            <textarea
              maxLength={300}
              value={extra}
              disabled={!!frozen || working}
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          <p className="file-hint">{t(locale, 'fileContextHint')}</p>
          {subtitle && (
            <label>
              {t(locale, 'fileWidth')}
              <input
                type="number"
                min={0}
                max={100}
                value={width}
                onChange={(e) => setWidth(Number(e.target.value))}
              />
            </label>
          )}
          <p className="file-hint">{t(locale, 'fileStructureHint')}</p>
        </details>
        {frozen && <p>{t(locale, 'fileFrozen')}</p>}
        {!!warnings.length && (
          <p role="alert">
            {t(locale, 'rulesStyleConflict')} {warnings.join(', ')}
          </p>
        )}
        <p className="file-hint" role="status">
          {t(locale, 'fileProgress', { count: done })} / {state.rows.length}
        </p>
        {frozen && (
          <progress
            aria-label={t(locale, 'fileProgress', { count: done })}
            value={done}
            max={Math.max(1, state.rows.length)}
          />
        )}
        {state.cancelled && <p role="status">{t(locale, 'fileCancelled')}</p>}
        <div className="file-toolbar translation-toolbar">
          <TranslationControls
            settings={{ ...context.settings, ...active.settings }}
            styles={styles}
            styleId={active.style.id}
            onUpdate={onUpdate}
            disabled={!!frozen || working}
          />
          {fileImport}
          <div className="file-actions">
            <button
              className="translate-button"
              onClick={() => void start()}
              disabled={working || done === state.rows.length || !!warnings.length}
            >
              {t(locale, frozen ? 'fileResume' : 'fileStart')}
            </button>
            {working && (
              <button className="outline-button" onClick={job.cancel}>
                {t(locale, 'cancel')}
              </button>
            )}
            <button
              className="outline-button"
              disabled={working || done !== state.rows.length}
              onClick={() => void save()}
            >
              <Download size={16} aria-hidden />
              {t(locale, 'fileExport')}
            </button>
          </div>
        </div>
      </section>
      {notice && <p role="status">{t(locale, notice)}</p>}
      <details className="file-options file-review-options">
        <summary>{t(locale, 'fileReview')}</summary>
        <p>{t(locale, 'fileReviewHint')}</p>
        <div className="file-actions">
          <label>
            {t(locale, 'fileReviewLimit')}
            <input
              type="number"
              min={1}
              max={10}
              value={reviewLimit}
              onChange={(e) => setReviewLimit(Number(e.target.value))}
            />
          </label>
          <button
            className="outline-button"
            disabled={
              working ||
              !state.rows.some((r) => r.status === 'done' && r.review !== 'done') ||
              reviewLimit < 1 ||
              reviewLimit > 10 ||
              !Number.isInteger(reviewLimit)
            }
            onClick={() => {
              if (window.confirm(t(locale, 'fileReviewConfirm', { count: reviewLimit })))
                void job.review(reviewLimit).catch(() => setNotice('invalidRequest'))
            }}
          >
            {t(locale, 'fileReview')}
          </button>
        </div>
      </details>
      <details className="file-content">
        <summary>
          {t(locale, 'fileContents')}
          {state.rows.some((row) => row.status === 'error') && (
            <span role="alert"> · {t(locale, 'fileError')}</span>
          )}
        </summary>
        <div className="file-segments">
          {state.rows.slice(page * 20, page * 20 + 20).map((row, n) => {
            const i = page * 20 + n
            return (
              <article className="file-segment" key={i}>
                <header>
                  <strong>{i + 1}</strong>
                  <span>
                    {t(
                      locale,
                      (
                        {
                          pending: 'filePending',
                          working: 'fileWorking',
                          done: 'fileDone',
                          error: 'fileError',
                        } as const
                      )[row.status],
                    )}
                  </span>
                  {row.status === 'error' && (
                    <button
                      disabled={working}
                      className="text-button"
                      onClick={() => void start(i)}
                    >
                      {t(locale, 'fileRetry')}
                    </button>
                  )}
                </header>
                <div className="file-columns">
                  <pre>{job.document.segments[i]}</pre>
                  <pre>{row.translation}</pre>
                </div>
                {row.error && (
                  <p role="alert">
                    {t(
                      locale,
                      (row.error in knownFileErrors
                        ? row.error
                        : knownFileErrors.fallback) as CopyKey,
                    )}
                  </p>
                )}
                {row.reviewText && <p className="file-review">{row.reviewText}</p>}
                {row.review === 'error' && <p>{t(locale, 'fileReviewError')}</p>}
              </article>
            )
          })}
        </div>
        {state.rows.length > 20 && (
          <div className="file-actions">
            <button
              className="outline-button"
              disabled={!page}
              onClick={() => setPage((p) => p - 1)}
            >
              {t(locale, 'historyPrevious')}
            </button>
            <span>
              {page + 1} / {Math.max(1, Math.ceil(state.rows.length / 20))}
            </span>
            <button
              className="outline-button"
              disabled={(page + 1) * 20 >= state.rows.length}
              onClick={() => setPage((p) => p + 1)}
            >
              {t(locale, 'historyNext')}
            </button>
          </div>
        )}
      </details>
    </>
  )
}
const knownFileErrors = {
  fileTokens: true,
  fileInvalid: true,
  fileLarge: true,
  fileFormat: true,
  fileIncomplete: true,
  invalidRequest: true,
  chatChanged: true,
  unconfigured: true,
  geminiModel: true,
  fallback: 'errorGeneric',
}

function DocumentLanguages({
  settings,
  onUpdate,
  disabled,
}: {
  settings: AppSettings
  onUpdate: (patch: Partial<AppSettings>) => void
  disabled: boolean
}) {
  const { locale } = settings
  return (
    <div className="file-fields">
      <fieldset disabled={disabled}>
        <LanguageSelector
          locale={locale}
          value={settings.sourceLanguage}
          source
          privateMode={settings.privateMode}
          onSelect={(sourceLanguage) => onUpdate({ sourceLanguage })}
        />
      </fieldset>
      <ArrowRight size={16} aria-hidden />
      <fieldset disabled={disabled}>
        <LanguageSelector
          locale={locale}
          value={settings.targetLanguage}
          privateMode={settings.privateMode}
          onSelect={(targetLanguage) => onUpdate({ targetLanguage })}
        />
      </fieldset>
    </div>
  )
}
