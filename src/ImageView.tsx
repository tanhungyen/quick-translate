import { TranslationControls } from './TranslationControls'
import { compileStyle, applicableTerms } from './domain/terminology'
import { beginRecording, completeRecording } from './application/historyRecording'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CircleAlert,
  Clipboard,
  Copy,
  ImagePlus,
  LoaderCircle,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react'
import { useLocalGeminiKey } from './application/useGeminiConnection'
import { modelName, type ModelId, type ModelSelection } from './domain/geminiModels'
import { MAX_TEXT_LENGTH, safeError } from './domain/translation'
import limits from '../server/src/imageContract.json'
import { prepareImage, type PreparedImage } from './infrastructure/prepareImage'
import { useOcrSession } from './application/ocrSession'
import { translationTiming, type TranslationTiming } from './application/translationTiming'
import { nativeCredentialPort } from './infrastructure/credentials'
import { chatOcrProvider } from './application/ocrProvider'
import type { ChatProfile } from './domain/chat'
import { connectionId, serviceId, type Destination } from './domain/connections'
import { createTranslationProvider } from './provider'
import { LanguageSelector } from './LanguageSelector'
import { RetryCountdown, TranslationProgress } from './TranslationProgress'
import { TranslationTime } from './TranslationTime'
import { RetryService } from './ServiceDialog'
import { t, getLanguage, providerCopy, type CopyKey } from './i18n'
import type {
  AppSettings,
  GlossaryTerm,
  TranslationResult,
  TranslationMode,
  TranslationStyle,
} from './types'
import './images.css'

type Item = PreparedImage & {
  id: number
  name: string
  reading?: { language: string; text: string }
  result?: TranslationResult
  elapsed?: TranslationTiming
  resultModel?: ModelId
  failedModel?: ModelId
  failedId?: string
  retryAt?: number
  other?: { name?: string; mode: AppSettings['providerMode'] }
  error?: CopyKey
}

function Preview({ image, name }: Pick<Item, 'image' | 'name'>) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(image)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [image])
  return url && <img src={url} alt={name} />
}

export function ImageView({
  profile,
  profiles = [],
  settings,
  models,
  style,
  styles,
  onUpdate,
  glossary,
  onCopy,
  onSettings,
  onLanguage,
}: {
  profile?: ChatProfile
  profiles?: ChatProfile[]
  settings: AppSettings
  models: ModelSelection | null
  style: TranslationStyle
  styles: TranslationStyle[]
  onUpdate: (patch: Partial<AppSettings>) => void
  glossary: GlossaryTerm[]
  onCopy: (value: string) => void
  onSettings: () => void
  onLanguage: (side: 'sourceLanguage' | 'targetLanguage', code: string) => void
}) {
  const { locale, providerMode, sourceLanguage, targetLanguage } = settings
  const reader = useOcrSession(sourceLanguage, settings.privateMode)
  const [mode, setMode] = useState<TranslationMode>(settings.translationMode)
  const [items, setItems] = useState<Item[]>([])
  const [selected, setSelected] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<CopyKey | null>(null)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [activeModel, setActiveModel] = useState<ModelId>()
  const [readingImage, setReadingImage] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const task = useRef<AbortController | null>(null)
  const pending = useRef<Pick<Item, 'id' | 'failedId' | 'failedModel' | 'other'> | null>(null)
  const nextId = useRef(1)
  const custom = settings.customId
  const chat = custom && profile?.id === custom && profile.config.model ? profile : undefined
  const provider = custom
    ? chat
      ? chatOcrProvider(chat)
      : null
    : createTranslationProvider(providerMode)
  const native = !custom && providerMode === 'byok' && Boolean(provider)
  const { status, refresh } = useLocalGeminiKey(nativeCredentialPort(), native, locale)
  const canTranslate = Boolean(
    chat || (provider && providerMode !== 'mock' && (!native || (models && status === 'present'))),
  )
  const current = items.find((item) => item.id === selected) ?? items[0]
  const defaultId = serviceId(settings)
  const waiting = items.filter(
    (item) =>
      !item.error &&
      (!item.reading ||
        item.reading.language !== sourceLanguage ||
        (canTranslate && !!item.reading.text && item.result?.targetLanguage !== targetLanguage)),
  )
  // Custom providers translate only the selected image. A batch action always shows its count.
  const batch =
    chat || (canTranslate && waiting.length === 1 && waiting[0] === current) ? [] : waiting
  const contextModel = native ? models?.imageModel : undefined
  const fastModel = native ? models?.fastModel : undefined
  const offerFast =
    canTranslate &&
    fastModel &&
    fastModel !== contextModel &&
    current?.failedModel === contextModel &&
    current?.error &&
    ['geminiTimeout', 'geminiServerTimeout', 'geminiCheckTimeout', 'geminiService'].includes(
      current.error,
    )
  const displayedModel =
    activeId === current?.id
      ? activeModel
      : (current?.failedModel ??
        current?.resultModel ??
        (current?.other ? undefined : contextModel))

  useEffect(
    () => () => {
      task.current?.abort()
      task.current = null
    },
    [],
  )
  useEffect(
    () => () => {
      task.current?.abort()
    },
    [
      custom,
      settings.privateMode,
      profile?.revision,
      providerMode,
      sourceLanguage,
      targetLanguage,
      mode,
      contextModel,
      fastModel,
      style.id,
      glossary,
    ],
  )

  const destination = custom ? custom + '@' + profile?.revision : providerMode
  const lastDestination = useRef(destination)
  useEffect(() => {
    if (lastDestination.current === destination) return
    lastDestination.current = destination
    setItems((rows) =>
      rows.map((row) => ({
        ...row,
        error: undefined,
        result: undefined,
        resultModel: undefined,
        failedModel: undefined,
        other: undefined,
        failedId: undefined,
        retryAt: undefined,
      })),
    )
  }, [destination])
  function begin() {
    if (task.current) return
    const controller = new AbortController()
    task.current = controller
    setBusy(true)
    setProblem(null)
    return controller
  }
  function finish(controller: AbortController) {
    if (task.current === controller) {
      task.current = null
      pending.current = null
      setBusy(false)
      setActiveId(null)
      setActiveModel(undefined)
      setReadingImage(false)
    }
  }
  function cancel() {
    const controller = task.current
    if (!controller) return
    const attempt = pending.current
    if (attempt && !controller.signal.aborted) {
      setSelected(attempt.id)
      setItems((rows) => rows.map((row) => (row.id === attempt.id ? { ...row, ...attempt } : row)))
    }
    controller.abort()
    reader.close()
    finish(controller)
  }

  async function addImages(files: readonly File[]) {
    if (!files.length) return
    const slots = limits.queueLimit - items.length
    if (slots <= 0) {
      setProblem('imageQueueLimit')
      return
    }
    const controller = begin()
    if (!controller) return
    try {
      if (files.length > slots) setProblem('imageQueueLimit')
      for (const file of files.slice(0, slots)) {
        const result = await prepareImage(file, controller.signal)
        controller.signal.throwIfAborted()
        if ('error' in result) {
          setProblem(result.error)
          continue
        }
        const item = { ...result, id: nextId.current++, name: file.name }
        setItems((previous) => [...previous, item])
        setSelected(item.id)
      }
    } catch {
      if (!controller.signal.aborted) setProblem('imageReadError')
    } finally {
      finish(controller)
    }
  }

  async function paste() {
    const controller = begin()
    if (!controller) return
    try {
      for (const item of await navigator.clipboard.read()) {
        controller.signal.throwIfAborted()
        const mime = item.types.find((value) =>
          ['image/png', 'image/jpeg', 'image/webp'].includes(value),
        )
        if (mime) {
          const blob = await item.getType(mime)
          controller.signal.throwIfAborted()
          finish(controller)
          await addImages([new File([blob], t(locale, 'clipboardImageName'), { type: mime })])
          return
        }
      }
    } catch {
      /* The explicit paste action reports clipboard failures below. */
    } finally {
      finish(controller)
    }
    if (!controller.signal.aborted) setProblem('pasteError')
  }

  // The navigation button can still have focus immediately after entering the Image page.
  useEffect(() => {
    function pasteFiles(event: ClipboardEvent) {
      if (
        event.defaultPrevented ||
        busy ||
        document.querySelector('dialog[open]') ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input, textarea')))
      )
        return
      const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
        file.type.startsWith('image/'),
      )
      if (!files.length) return
      event.preventDefault()
      void addImages(files)
    }
    document.addEventListener('paste', pasteFiles)
    return () => document.removeEventListener('paste', pasteFiles)
  })

  async function translateImages(images: Item[], retryWithFast = false, once?: Destination) {
    if (!images.length || ((chat || once) && (images.length !== 1 || images[0] !== current))) return
    if (
      once &&
      (!current.failedId ||
        current.reading?.language !== sourceLanguage ||
        !current.reading.text.trim())
    )
      return
    const engine = once
      ? once.profile
        ? chatOcrProvider(once.profile)
        : createTranslationProvider(once.providerMode)
      : provider
    const chosenId = once ? (once.profile?.id ?? connectionId(once.providerMode)) : defaultId
    const other =
      once && chosenId !== defaultId
        ? { name: once.profile?.config.name, mode: once.providerMode }
        : undefined
    const direct = once ? !once.profile && once.providerMode === 'byok' : native
    if (once && (!engine || (direct && !models) || (!once.profile && once.providerMode === 'mock')))
      return
    const controller = begin()
    if (!controller) return
    const { signal } = controller
    const historyContext = {
      settings: { ...settings, translationMode: retryWithFast ? ('fast' as const) : mode },
      style,
      glossary,
      models,
    }
    // An explicit retry uses the saved Fast model for this request only.
    const model = retryWithFast ? fastModel : direct ? models?.imageModel : undefined
    setActiveModel(model)
    try {
      for (const item of images) {
        if (signal.aborted) break
        const recording = beginRecording(historyContext, '', 'image')
        const start = performance.now()
        let ocr: number | 'reused' = 'reused'
        setSelected(item.id)
        setActiveId(item.id)
        setItems((previous) =>
          previous.map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  error: undefined,
                  failedModel: undefined,
                  failedId: undefined,
                  retryAt: undefined,
                  other: undefined,
                  ...(once || row.other ? { result: undefined, resultModel: undefined } : {}),
                }
              : row,
          ),
        )
        let reading = item.reading
        if (!reading?.text || reading.language !== sourceLanguage) {
          setReadingImage(true)
          try {
            const readStart = performance.now()
            const text = await reader.read(item.image, sourceLanguage, signal)
            ocr = performance.now() - readStart
            signal.throwIfAborted()
            reading = { language: sourceLanguage, text }
            setItems((previous) =>
              previous.map((row) =>
                row.id === item.id
                  ? { ...row, reading, result: undefined, resultModel: undefined }
                  : row,
              ),
            )
          } catch {
            if (!signal.aborted)
              setItems((previous) =>
                previous.map((row) =>
                  row.id === item.id ? { ...row, error: 'imageOcrError' } : row,
                ),
              )
            break
          }
        }
        setReadingImage(false)
        if (!reading.text.trim() || !engine || (!once && !canTranslate)) continue
        if (reading.text.length > MAX_TEXT_LENGTH) {
          setItems((previous) =>
            previous.map((row) =>
              row.id === item.id ? { ...row, error: 'imageOcrTooLong' } : row,
            ),
          )
          break
        }
        // Only a provider request can be retried. Preparation and OCR stay local.
        pending.current = { id: item.id, failedId: chosenId, failedModel: model, other }
        try {
          const providerStart = performance.now()
          const result = await engine.translateText(
            {
              inputType: 'text',
              sourceContent: reading.text,
              sourceLanguage,
              targetLanguage,
              mode: retryWithFast ? 'fast' : mode,
              style: compileStyle(style),
              glossary: applicableTerms(glossary, reading.text, sourceLanguage, targetLanguage),
            },
            signal,
            model,
          )
          signal.throwIfAborted()
          if (recording) recording.snapshot.sourceContent = reading.text
          void completeRecording(recording, result, signal)
          const customProfile = once ? once.profile : chat
          const elapsed = translationTiming(
            start,
            providerStart,
            customProfile ? 'chat' : (once?.providerMode ?? providerMode),
            result.requestId,
            customProfile?.revision,
            ocr,
          )
          setItems((previous) =>
            previous.map((row) =>
              row.id === item.id ? { ...row, result, elapsed, resultModel: model, other } : row,
            ),
          )
        } catch (error) {
          if (signal.aborted) return
          const { code, retryAt } = safeError(error)
          setItems((previous) =>
            previous.map((row) =>
              row.id === item.id
                ? { ...row, error: code, failedModel: model, failedId: chosenId, retryAt, other }
                : row,
            ),
          )
          if (code === 'geminiChanged' || code === 'geminiNoKey' || code === 'geminiVault')
            refresh()
          break
        } finally {
          if (task.current === controller) pending.current = null
        }
      }
    } finally {
      finish(controller)
    }
  }
  const locked = busy
  return (
    <div className="subpage image-workspace">
      <header className="image-heading">
        <h1>{t(locale, 'imageTitle')}</h1>
      </header>
      <div className="image-studio">
        <fieldset className="image-languages language-bar" disabled={locked}>
          <LanguageSelector
            locale={locale}
            source
            autoLabel={t(locale, 'imageOcrAuto')}
            privateMode={settings.privateMode}
            value={sourceLanguage}
            onSelect={(code) => onLanguage('sourceLanguage', code)}
          />
          <ArrowRight className="image-direction" size={16} aria-hidden />
          <LanguageSelector
            locale={locale}
            privateMode={settings.privateMode}
            value={targetLanguage}
            onSelect={(code) => onLanguage('targetLanguage', code)}
          />
        </fieldset>
        <div className={current ? 'image-body has-image' : 'image-body'}>
          <section
            className="image-import"
            aria-label={t(locale, 'image')}
            tabIndex={0}
            onDragOver={(event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = locked ? 'none' : 'copy'
            }}
            onDrop={(event) => {
              event.preventDefault()
              void addImages(Array.from(event.dataTransfer.files))
            }}
          >
            {current ? (
              <figure className="image-preview">
                <Preview key={current.id} image={current.image} name={current.name} />
              </figure>
            ) : (
              <div className="image-drop-hint">
                <ImagePlus size={28} strokeWidth={1.5} aria-hidden />
                <strong>{t(locale, 'dropImage')}</strong>
                <small>{t(locale, 'imageLimits')}</small>
              </div>
            )}
            <div className="image-import-actions">
              <button
                type="button"
                className="outline-button"
                disabled={locked}
                onClick={() => input.current?.click()}
              >
                <Plus size={16} aria-hidden />
                {t(locale, current ? 'addImage' : 'chooseFile')}
              </button>
              <button
                type="button"
                className="outline-button"
                disabled={locked}
                aria-label={t(locale, 'pasteImage')}
                onClick={paste}
              >
                <Clipboard size={15} aria-hidden />
                {t(locale, 'pasteText')}
              </button>
              {current && (
                <button
                  type="button"
                  className="outline-button image-remove"
                  disabled={locked}
                  aria-label={t(locale, 'removeImage') + ' · ' + current.name}
                  title={t(locale, 'removeImage')}
                  onClick={() => {
                    reader.close()
                    setItems((previous) => previous.filter((row) => row.id !== current.id))
                  }}
                >
                  <Trash2 size={16} aria-hidden />
                </button>
              )}
            </div>
            <input
              ref={input}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
              hidden
              aria-label={t(locale, 'chooseFile')}
              onChange={(event) => {
                void addImages(Array.from(event.target.files ?? []))
                event.target.value = ''
              }}
            />
          </section>
          {current && (
            <section className="image-reading" key={current.id} aria-live="polite">
              <header className="image-output-heading">
                <h2>{t(locale, 'result')}</h2>
                {current.result && activeId !== current.id && (
                  <TranslationTime locale={locale} value={current.elapsed} />
                )}
                {displayedModel && (
                  <small className="image-model" title={displayedModel}>
                    {modelName(displayedModel)}
                  </small>
                )}
                {current.result?.translation && (
                  <button
                    type="button"
                    className="pane-action"
                    onClick={() => onCopy(current.result!.translation)}
                  >
                    <Copy size={14} aria-hidden />
                    {t(locale, 'copy')}
                  </button>
                )}
              </header>
              {activeId === current.id && (
                <p className="image-placeholder" role="status">
                  <LoaderCircle size={17} className="image-spinner" aria-hidden />
                  {readingImage ? (
                    t(locale, 'imageOcrReading')
                  ) : (
                    <TranslationProgress locale={locale} gemini={!!activeModel} />
                  )}
                </p>
              )}
              {current.other && (
                <small className="origin-note">
                  {t(locale, current.failedId ? 'lastAttempt' : 'onceResult')}{' '}
                  {current.other.name ?? t(locale, providerCopy[current.other.mode].label)}
                </small>
              )}
              {current.failedId && !current.error && (
                <p role="status" className="image-placeholder">
                  {t(locale, 'chatCancelled')}
                </p>
              )}
              {current.error && (
                <p role="alert" className="image-problem">
                  <CircleAlert size={16} aria-hidden />
                  {t(locale, current.error)}
                </p>
              )}
              <RetryCountdown locale={locale} retryAt={current.retryAt} />
              {!busy && current.failedId && current.reading?.language === sourceLanguage && (
                <RetryService
                  settings={{ ...settings, translationMode: mode }}
                  models={models}
                  profiles={profiles}
                  purpose="image"
                  failedId={current.failedId}
                  onPick={(choice) => void translateImages([current], false, choice)}
                />
              )}
              {offerFast && !busy && (
                <button
                  type="button"
                  className="outline-button image-fast-retry"
                  onClick={() => void translateImages([current], true)}
                >
                  <Zap size={14} aria-hidden />
                  {t(locale, 'geminiTryModel', { model: modelName(fastModel) })}
                </button>
              )}
              {current.result && (
                <p className="image-output image-translation">{current.result.translation}</p>
              )}
              {current.reading?.text ? (
                <details className="image-original" key={current.reading.language}>
                  <summary>{t(locale, 'imageSourceRead')}</summary>
                  {current.result && current.result.detectedSourceLanguage !== 'auto' && (
                    <small>{getLanguage(current.result.detectedSourceLanguage, locale)}</small>
                  )}
                  <p className="image-output">{current.reading.text}</p>
                  <div className="pane-actions">
                    <button
                      type="button"
                      className="pane-action"
                      onClick={() => onCopy(current.reading!.text)}
                    >
                      {t(locale, 'copySource')}
                    </button>
                    {current.result && (
                      <button
                        type="button"
                        className="pane-action"
                        onClick={() =>
                          onCopy(current.reading!.text + '\n\n' + current.result!.translation)
                        }
                      >
                        {t(locale, 'copyBoth')}
                      </button>
                    )}
                  </div>
                </details>
              ) : current.reading && !current.error && activeId !== current.id ? (
                <p role="status" className="image-placeholder">
                  {t(locale, 'imageNoText')}
                </p>
              ) : null}
              {current.result?.warnings.map((warning, i) => (
                <p className="image-warning" key={i}>
                  {warning}
                </p>
              ))}
              {!current.reading && !current.error && activeId !== current.id && (
                <p className="image-placeholder">{t(locale, 'emptyResult')}</p>
              )}
            </section>
          )}
        </div>
        {items.length > 1 && (
          <ul className="image-queue" aria-label={t(locale, 'imageQueue')}>
            {items.map((item) => {
              const state =
                item.id === activeId
                  ? 'translating'
                  : item.error
                    ? 'lastFailed'
                    : item.reading && !waiting.includes(item)
                      ? 'imageDone'
                      : 'imageWaiting'
              return (
                <li key={item.id} className={item.id === current?.id ? 'image-selected' : ''}>
                  <button
                    type="button"
                    className="image-entry"
                    aria-pressed={item.id === current?.id}
                    title={item.name + ' · ' + t(locale, state)}
                    onClick={() => setSelected(item.id)}
                  >
                    {item.id === activeId ? (
                      <LoaderCircle
                        size={14}
                        className="image-spinner"
                        aria-label={t(locale, state)}
                      />
                    ) : item.error ? (
                      <CircleAlert size={14} aria-label={t(locale, state)} />
                    ) : state === 'imageDone' ? (
                      <Check size={14} aria-label={t(locale, state)} />
                    ) : null}
                    <span>{item.name}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <footer className="image-footer translation-toolbar">
          {problem && (
            <span role="alert" className="image-problem">
              <CircleAlert size={16} aria-hidden />
              {t(locale, problem)}
            </span>
          )}
          {current && !canTranslate && !busy && (
            <div className="image-notice">
              <span>
                {t(
                  locale,
                  native && status !== 'present'
                    ? models
                      ? status
                      : 'modelsInvalid'
                    : 'imageChooseProvider',
                )}
              </span>
              <button type="button" className="text-button" onClick={onSettings}>
                {t(locale, 'settings')}
              </button>
            </div>
          )}
          {current && canTranslate && !busy && !problem && (
            <small className="image-notice">
              {chat ? t(locale, 'ocrReview') + ' ' + chat.config.base : t(locale, 'imageTextOnly')}
            </small>
          )}
          {busy && !activeId && <span role="status">{t(locale, 'imagePreparing')}</span>}
          <TranslationControls
            settings={{ ...settings, translationMode: mode }}
            styles={styles}
            styleId={style.id}
            disabled={locked}
            onUpdate={(patch) => {
              if (patch.translationMode) setMode(patch.translationMode)
              onUpdate(patch)
            }}
          />
          <div className="image-actions">
            {busy ? (
              <button type="button" className="outline-button" onClick={cancel}>
                {t(locale, 'cancel')}
              </button>
            ) : (
              <>
                {current &&
                  ((canTranslate && !batch.length) || current.error || current.result) && (
                    <button
                      type="button"
                      className={batch.length ? 'outline-button' : 'translate-button'}
                      onClick={() => void translateImages([current])}
                    >
                      {t(
                        locale,
                        !canTranslate
                          ? 'imageReadAgain'
                          : current.other
                            ? 'retryDefault'
                            : current.failedId ||
                                current.error ||
                                current.result ||
                                current.reading?.text === ''
                              ? 'retryTranslation'
                              : 'translateNow',
                      )}
                    </button>
                  )}
                {!!batch.length && (
                  <button
                    type="button"
                    className="translate-button"
                    onClick={() => void translateImages(batch)}
                  >
                    {t(locale, canTranslate ? 'imageTranslate' : 'imageRead', {
                      count: batch.length,
                    })}
                    <ArrowRight size={15} aria-hidden />
                  </button>
                )}
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}
