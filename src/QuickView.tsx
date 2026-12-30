import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useAppearance } from './application/useAppearance'
import { ArrowUpRight, Clipboard, Copy, LockKeyhole, Pin, Sparkles, X } from 'lucide-react'
import { TranslationOrchestrator } from './application/translationOrchestrator'
import { builtInStyles, languages } from './data'
import { MAX_TEXT_LENGTH } from './domain/translation'
import { resultSchema } from './domain/validation'
import { getStyleName, languageOption, providerCopy, t, type CopyKey } from './i18n'
import {
  listenClipboard,
  observeDesktop,
  quickRequest,
  readDesktop,
  saveDesktop,
} from './infrastructure/desktop'
import { createTranslationProvider } from './provider'
import { chatSupported, editChat, translateChat } from './infrastructure/chat'
import type { ChatProfile } from './domain/chat'
import { originId, routeOnce, serviceId, type Destination } from './domain/connections'
import { RetryService } from './ServiceDialog'
import { RetryCountdown, TranslationProgress } from './TranslationProgress'
import { TranslationTime } from './TranslationTime'
import { ChatDiagnostics } from './ChatDiagnostics'
import { storage } from './storage'
import type { TranslationMode } from './types'
import './quick.css'

function readProfile() {
  const styles = storage.styles().filter((item) => item.isEnabled)
  return {
    settings: storage.settings(),
    styles: styles.length ? styles : builtInStyles,
    models: storage.models(),
    glossary: storage.glossary(),
  }
}

const targets = languages.filter((item) => item.code !== 'auto')
function clipboardError(error: unknown): CopyKey {
  switch (error) {
    case 'quickClipboardLong':
    case 'quickClipboardEmpty':
    case 'quickClipboardInvalid':
    case 'quickClipboardBusy':
      return error
    default:
      return 'quickFailed'
  }
}

export function QuickView() {
  const [engine] = useState(
    () => new TranslationOrchestrator(createTranslationProvider, translateChat),
  )
  const { output, problem, loading, retryAt, attempt, cancelled } = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
  )
  const [{ settings, styles, models, glossary }, setProfile] = useState(readProfile)
  const [profiles, setProfiles] = useState<ChatProfile[]>([])
  const profile = profiles.find((p) => p.id === settings.customId)
  const canRetry = !!problem || !!cancelled
  const needsList = !!settings.customId || (canRetry && chatSupported())
  const [epoch, reload] = useState(0)
  const pendingList = useRef<ReturnType<typeof editChat> | null>(null)
  useEffect(() => {
    let stale = false
    if (needsList)
      void (pendingList.current = editChat({ action: 'list' }))
        .then((list) => {
          if (!stale) setProfiles(list.profiles)
        })
        .catch(() => {
          if (!stale) setNotice('chatStore')
        })
        .finally(() => {
          if (!stale) pendingList.current = null
        })
    return () => {
      stale = true
      pendingList.current = null
    }
  }, [needsList, settings.customId, epoch])
  const [onTop, setOnTop] = useState(() => readDesktop().quickAlwaysOnTop)
  const [pinning, setPinning] = useState(false)
  const [target, setTarget] = useState<string>()
  const [styleId, setStyle] = useState<string>()
  const [mode, setMode] = useState<TranslationMode>()
  const [source, setSource] = useState('')
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<CopyKey>()
  const revision = useRef(0)
  const editor = useRef<HTMLTextAreaElement>(null)
  const clipboardHandler = useRef<() => void>(() => {})
  const { locale, providerMode, theme } = settings
  const targetLanguage =
    targets.find((item) => item.code === (target ?? settings.targetLanguage))?.code ??
    targets[0].code
  const style = styles.find((item) => item.id === (styleId ?? settings.defaultStyleId)) ?? styles[0]
  const translationMode = mode ?? settings.translationMode
  const busy = reading || loading
  const result = output?.value
  const context = {
    profile,
    settings: { ...settings, targetLanguage, translationMode },
    style,
    models,
    glossary,
  }

  function invalidate() {
    revision.current++
    setReading(false)
    setNotice(undefined)
    engine.reset()
  }

  async function send(text: string, token: number, once?: Destination, start = performance.now()) {
    const saved = storage.settings()
    if (saved.customId !== settings.customId || saved.providerMode !== settings.providerMode)
      return setNotice('chatChanged')
    const next = once ? { ...context, ...routeOnce(context.settings, once) } : context
    if (!next.settings.customId) return engine.translateText(next, text, start)
    setReading(true)
    try {
      const list = await (pendingList.current ?? editChat({ action: 'list' }))
      if (token !== revision.current) return
      const current = list.profiles.find((p) => p.id === next.settings.customId)
      setProfiles(list.profiles)
      if (
        !current?.config.model ||
        (next.profile && current.revision !== next.profile.revision) ||
        serviceId(storage.settings()) !== serviceId(settings)
      ) {
        return setNotice('chatChanged')
      }
      await engine.translateText({ ...next, profile: current }, text, start)
    } catch {
      if (token === revision.current) setNotice('chatStore')
    } finally {
      if (token === revision.current) setReading(false)
    }
  }
  async function translateClipboard() {
    if (busy || document.querySelector('dialog[open]')) return
    const start = performance.now()
    const token = ++revision.current
    setReading(true)
    setNotice(undefined)
    try {
      const text = await quickRequest<string>({ action: 'clipboard' })
      if (token !== revision.current) return
      if (typeof text !== 'string' || !text.trim()) return setNotice('quickClipboardEmpty')
      if (text.length > MAX_TEXT_LENGTH) return setNotice('quickClipboardLong')
      engine.reset()
      setSource(text)
      await send(text, token, undefined, start)
    } catch (error) {
      if (token === revision.current) setNotice(clipboardError(error))
    } finally {
      if (token === revision.current) setReading(false)
    }
  }

  useLayoutEffect(() => {
    clipboardHandler.current = () => void translateClipboard()
  })

  useAppearance(theme, locale)

  useEffect(() => {
    const invalidateClipboard = () => {
      revision.current++
    }
    const stopProfile = storage.observePreferences(() => {
      revision.current++
      engine.reset()
      setReading(false)
      setNotice(undefined)
      pendingList.current = null
      setProfiles([])
      reload((n) => n + 1)
      setProfile(readProfile())
    })
    const stopDesktop = observeDesktop(() => setOnTop(readDesktop().quickAlwaysOnTop))
    let disposed = false
    let stopClipboard: (() => void) | undefined
    void listenClipboard(() => {
      if (!disposed) clipboardHandler.current()
    })
      .then((off) => {
        if (disposed) return off()
        stopClipboard = off
        return quickRequest({ action: 'ready' })
      })
      .catch(() => {
        if (!disposed) setNotice('quickFailed')
      })
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      revision.current++
      engine.cancel()
      setReading(false)
      void quickRequest({ action: 'close' }).catch(() => setNotice('quickFailed'))
    }
    window.addEventListener('keydown', escape)
    editor.current?.focus()
    return () => {
      disposed = true
      invalidateClipboard()
      engine.reset()
      stopProfile()
      stopDesktop()
      stopClipboard?.()
      window.removeEventListener('keydown', escape)
    }
  }, [engine])

  useEffect(() => {
    if (notice !== 'copiedToast') return
    const timer = window.setTimeout(() => setNotice(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [notice])

  async function pin() {
    setPinning(true)
    setNotice(undefined)
    try {
      const enabled = !onTop
      await quickRequest({ action: 'alwaysOnTop', enabled })
      setOnTop(enabled)
      if (!saveDesktop({ ...readDesktop(), quickAlwaysOnTop: enabled })) setNotice('saveError')
    } catch {
      setNotice('quickFailed')
    } finally {
      setPinning(false)
    }
  }

  async function copy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.translation)
      setNotice('copiedToast')
    } catch {
      setNotice('copyError')
    }
  }

  async function openMain() {
    try {
      const draft = {
        source,
        targetLanguage,
        ...(output?.source === 'chat'
          ? { origin: output.profileId, profileName: output.profileName }
          : { origin: output && output.source !== 'history' ? output.source : providerMode }),
        result: result ? resultSchema.parse(result) : null,
      }
      await quickRequest({ action: 'openMain', draft })
    } catch {
      setNotice('quickFailed')
    }
  }

  function translate(once?: Destination) {
    if (!source.trim() || busy) return
    setNotice(undefined)
    void send(source, ++revision.current, once)
  }

  function cancel() {
    revision.current++
    setReading(false)
    engine.cancel()
  }

  const status = notice ?? problem ?? (cancelled ? 'chatCancelled' : null)
  const failedId = canRetry && attempt ? originId(attempt) : undefined
  const otherResult =
    output && output.source !== 'history' && originId(output) !== serviceId(settings)
  const otherError = !!failedId && failedId !== serviceId(settings)
  return (
    <main className="quick-view">
      <header className="quick-header">
        <span className="brand-mark">
          <Sparkles size={16} />
        </span>
        <strong>{t(locale, 'quickTitle')}</strong>
        <span className="quick-provider">
          {settings.customId
            ? (profile?.config.name ?? t(locale, 'chatTitle'))
            : t(locale, providerCopy[providerMode].label)}
        </span>
        {settings.privateMode && (
          <span
            className="quick-private"
            role="img"
            aria-label={t(locale, 'privateMode')}
            title={t(locale, 'privateMode')}
          >
            <LockKeyhole size={15} />
          </span>
        )}
        <button
          className="icon-button"
          title={t(locale, 'quickAlwaysOnTop')}
          aria-label={t(locale, 'quickAlwaysOnTop')}
          aria-pressed={onTop}
          disabled={pinning}
          onClick={() => void pin()}
        >
          <Pin size={16} />
        </button>
      </header>
      <div className="quick-choices">
        <label>
          {t(locale, 'targetLanguage')}
          <select
            value={targetLanguage}
            onChange={(event) => {
              invalidate()
              setTarget(event.target.value)
            }}
          >
            {targets.map((item) => (
              <option key={item.code} value={item.code}>
                {languageOption(item.code, locale)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t(locale, 'quickStyle')}
          <select
            value={style.id}
            onChange={(event) => {
              invalidate()
              setStyle(event.target.value)
            }}
          >
            {styles.map((item) => (
              <option key={item.id} value={item.id}>
                {getStyleName(item, locale)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t(locale, 'quickMode')}
          <select
            value={translationMode}
            onChange={(event) => {
              invalidate()
              setMode(event.target.value === 'quality' ? 'quality' : 'fast')
            }}
          >
            <option value="fast">{t(locale, 'fast')}</option>
            <option value="quality">{t(locale, 'quality')}</option>
          </select>
        </label>
      </div>
      <section className="quick-pane">
        <div className="quick-row">
          <label htmlFor="quick-source">{t(locale, 'quickSource')}</label>
          <span className="quick-count">
            {source.length.toLocaleString(locale)} / {MAX_TEXT_LENGTH.toLocaleString(locale)}
          </span>
          <button
            className="icon-button"
            aria-label={t(locale, 'clear')}
            title={t(locale, 'clear')}
            disabled={!source}
            onClick={() => {
              invalidate()
              setSource('')
              editor.current?.focus()
            }}
          >
            <X size={15} />
          </button>
        </div>
        <textarea
          id="quick-source"
          ref={editor}
          value={source}
          maxLength={MAX_TEXT_LENGTH}
          spellCheck={false}
          autoComplete="off"
          placeholder={t(locale, 'sourcePlaceholder')}
          onChange={(event) => {
            invalidate()
            setSource(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.ctrlKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              translate()
            }
          }}
        />
      </section>
      <div className="quick-actions">
        <button disabled={busy} onClick={() => void translateClipboard()}>
          <Clipboard size={15} />
          {t(locale, 'quickClipboard')}
        </button>
        {busy ? (
          <button onClick={cancel}>{t(locale, 'cancel')}</button>
        ) : (
          <button className="quick-primary" disabled={!source.trim()} onClick={() => translate()}>
            <Sparkles size={15} />
            {t(
              locale,
              otherError || otherResult ? 'retryDefault' : canRetry ? 'quickRetry' : 'translateNow',
            )}
          </button>
        )}
      </div>
      <section
        className="quick-pane quick-output"
        aria-busy={busy}
        data-empty-retry={!busy && canRetry && !result}
      >
        <div className="quick-row">
          <label htmlFor="quick-result">{t(locale, 'quickTarget')}</label>
          {!busy && output && output.source !== 'history' && output.inputType === 'text' && (
            <TranslationTime locale={locale} value={output.elapsed} />
          )}
          <button
            className="quick-copy"
            disabled={!result}
            aria-label={t(locale, 'quickCopy')}
            title={t(locale, 'quickCopy')}
            onClick={() => void copy()}
          >
            <Copy size={14} />
            {t(locale, 'copy')}
          </button>
        </div>
        {otherResult && (
          <small className="origin-note">
            {t(locale, 'onceResult')}{' '}
            {output.source === 'chat'
              ? output.profileName
              : t(locale, providerCopy[output.source].label)}
          </small>
        )}
        <textarea
          id="quick-result"
          readOnly
          value={result?.translation ?? ''}
          placeholder={t(locale, busy ? 'translating' : 'emptyResult')}
        />
      </section>
      {status && (
        <div
          className="quick-notice"
          role={status === 'copiedToast' || status === 'chatCancelled' ? 'status' : 'alert'}
        >
          {!notice && otherError && attempt && (
            <small className="origin-note">
              {t(locale, 'lastAttempt')}{' '}
              {attempt.source === 'chat'
                ? attempt.name
                : t(locale, providerCopy[attempt.source].label)}
            </small>
          )}
          {t(locale, status)}
        </div>
      )}
      {canRetry && !busy && (
        <>
          <RetryCountdown locale={locale} retryAt={retryAt} />
          <RetryService
            settings={context.settings}
            models={models}
            profiles={profiles}
            purpose="quick"
            failedId={failedId}
            onPick={translate}
          />
        </>
      )}
      {attempt?.revision && problem && (
        <ChatDiagnostics locale={locale} revision={attempt.revision} problem={problem} />
      )}
      <footer className="quick-footer">
        <span>
          {loading ? (
            <TranslationProgress locale={locale} gemini={attempt?.source === 'byok'} />
          ) : (
            t(locale, busy ? 'translating' : 'quickInstruction')
          )}
        </span>
        <button disabled={busy || !source.trim()} onClick={() => void openMain()}>
          {t(locale, 'quickOpenMain')}
          <ArrowUpRight size={14} />
        </button>
      </footer>
    </main>
  )
}
