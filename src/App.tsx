import { TranslationControls } from './TranslationControls'
import { useAppearance } from './application/useAppearance'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight,
  CircleHelp,
  BookOpen,
  Clipboard,
  Copy,
  History,
  ImagePlus,
  Languages,
  LayoutGrid,
  LockKeyhole,
  Menu,
  MessageSquareText,
  Moon,
  PanelLeftClose,
  Plus,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
  Zap,
} from 'lucide-react'
import { useDesktop, type DesktopControls } from './application/useDesktop'
import { DesktopSettings } from './DesktopSettings'
import { HistoryView } from './HistoryView'
import { PrivacyView } from './PrivacyView'
import { DocumentView } from './DocumentView'
import { parseStyles, parseTerms } from './domain/terminology'
import { historyConsent, setHistoryPrivacy } from './infrastructure/history'
import { invalidateHistoryPrivacy } from './application/historyRecording'
import { version } from '../package.json'
import { changesTranslation } from './application/translationOrchestrator'
import { builtInStyles } from './data'
import { LanguageSelector } from './LanguageSelector'
import { ImageView } from './ImageView'
import { ScreenSettings, ScreenView } from './ScreenView'
import { useScreen, type ScreenControls } from './application/useScreen'
import { RetryCountdown, TranslationProgress } from './TranslationProgress'
import { TranslationTime } from './TranslationTime'
import { useProfiles, type Profiles } from './application/useProfiles'
import { originId, serviceId } from './domain/connections'
import { ServiceDialog, RetryService } from './ServiceDialog'
import { providerCopy } from './i18n'
import { ChatDiagnostics } from './ChatDiagnostics'
import { ProviderSettings, Diagnostics } from './ProviderSettings'
import {
  changesActiveModel,
  modelRoute,
  sameModels,
  type ModelSelection,
} from './domain/geminiModels'
import type { ModelPreferences } from './ModelSettings'
import { SetupGuide } from './SetupGuide'
import { t, getLanguage, type CopyKey } from './i18n'
import { MAX_TEXT_LENGTH } from './domain/translation'
import { useTranslation } from './useTranslation'
import { storage } from './storage'
import { StylesView, StyleModal } from './StylesView'
import type { AppSettings, GlossaryTerm, HistoryItem, Locale, TranslationStyle } from './types'
import { newId } from './utils'

const navGroups = [
  {
    label: 'workspace',
    items: [
      ['translate', MessageSquareText],
      ['image', ImagePlus],
      ['screen', LayoutGrid],
      ['documents', BookOpen],
    ],
  },
  {
    label: 'library',
    items: [
      ['history', History],
      ['styles', SlidersHorizontal],
    ],
  },
] as const

type View = (typeof navGroups)[number]['items'][number][0] | 'settings' | 'privacy'

export default function App() {
  const [guide, setGuide] = useState<'first' | 'review' | null>(() =>
    storage.isNewProfile() ? 'first' : null,
  )
  const returnFocus = useRef<'guide' | 'editor' | null>(null)
  const [settings, setSettings] = useState(storage.settings)
  const [savingHistory, setSavingHistory] = useState(historyConsent)
  useEffect(() => {
    const changed = () => setSavingHistory(historyConsent())
    window.addEventListener('qt-history-policy', changed)
    window.addEventListener('storage', changed)
    return () => {
      window.removeEventListener('qt-history-policy', changed)
      window.removeEventListener('storage', changed)
    }
  }, [])
  const [models, setModels] = useState(storage.models)
  const sourceSelect = useRef<HTMLSelectElement>(null)
  const sourceEditor = useRef<HTMLTextAreaElement>(null)
  const draftRevision = useRef(0)
  const [resultOnly, setResultOnly] = useState(false)
  const [styles, setStyles] = useState(storage.styles)
  const [glossary, setGlossary] = useState(storage.glossary)
  const [view, setView] = useState<View>('translate')
  const [documentsVisited, setDocumentsVisited] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [toast, setToast] = useState<{ key: CopyKey; error: boolean } | null>(null)
  const [styleModal, setStyleModal] = useState<TranslationStyle | 'new' | null>(null)
  const { locale, sourceLanguage, targetLanguage, translationMode } = settings
  const [choosing, setChoosing] = useState(false)
  const catalog = useProfiles()
  const custom = settings.customId
  const profile = catalog.profiles.find((p) => p.id === custom)
  const route = models && modelRoute(models, translationMode)
  const available = styles.some((item) => item.isEnabled) ? styles : builtInStyles
  const enabled = available.filter((item) => item.isEnabled)
  const style = enabled.find((item) => item.id === settings.defaultStyleId) ?? enabled[0]
  const {
    sourceText,
    output,
    attempt,
    cancelled,
    retryAt,
    uncertain,
    detectedSource,
    loading,
    problem,
    connection,
    providerHint,
    available: providerAvailable,
    canTranslate,
    translate,
    retryWith,
    cancel,
    resetResult,
    changeSource: setDraftText,
    showQuick,
    showHistory,
  } = useTranslation(
    { profile, settings, style, glossary, models },
    !guide && view === 'translate',
    locale,
  )

  const defaultId = serviceId(settings)
  const failedId = attempt && originId(attempt)
  const usedOther = output && output.source !== 'history' && originId(output) !== defaultId
  const screenControls = useScreen(
    { profile, settings, style, glossary, models },
    !guide && !styleModal,
    () => navigate('screen'),
    (globalShortcut) => update({ globalShortcut }),
  )
  const desktopControls = useDesktop(screenControls.supported, guide !== 'first', settings, {
    failed: () => setToast({ key: 'quickFailed', error: true }),
    privacy: (privateMode) => update({ privateMode }),
    settings: () => {
      if (!styleModal && guide !== 'first') {
        setGuide(null)
        navigate('settings')
      }
    },
    draft: (draft) => {
      if (guide || styleModal) {
        setToast({ key: 'quickFailed', error: true })
        return
      }
      if (
        (loading || (sourceText && sourceText !== draft.source)) &&
        !window.confirm(t(locale, 'quickReplace'))
      )
        return
      draftRevision.current++
      setResultOnly(false)
      update({ targetLanguage: draft.targetLanguage })
      showQuick(draft.source, draft.result, draft.origin, draft.profileName)
      navigate('translate')
    },
  })
  function changeSource(value: string) {
    draftRevision.current++
    setDraftText(value)
  }

  async function pasteSource() {
    const editor = sourceEditor.current
    if (!editor || resultOnly) return
    const revision = draftRevision.current
    const { selectionStart, selectionEnd, value } = editor
    try {
      const clipboard = await navigator.clipboard.readText()
      if (!clipboard || sourceEditor.current !== editor || draftRevision.current !== revision)
        return
      const available = Math.max(0, MAX_TEXT_LENGTH - value.length + selectionEnd - selectionStart)
      let inserted = clipboard.slice(0, available)
      // A UTF-16 limit can cut a surrogate pair at the end of the pasted text.
      if (inserted.length < clipboard.length && /[\uD800-\uDBFF]$/.test(inserted))
        inserted = inserted.slice(0, -1)
      if (inserted) {
        changeSource(value.slice(0, selectionStart) + inserted + value.slice(selectionEnd))
        editor.focus()
        requestAnimationFrame(() => {
          if (sourceEditor.current === editor && draftRevision.current === revision + 1) {
            const caret = selectionStart + inserted.length
            editor.setSelectionRange(caret, caret)
          }
        })
      }
      if (inserted.length < clipboard.length) setToast({ key: 'pasteLimited', error: false })
    } catch {
      if (sourceEditor.current === editor && draftRevision.current === revision)
        setToast({ key: 'pasteTextError', error: true })
    }
  }

  function selectLanguage(side: 'sourceLanguage' | 'targetLanguage', code: string) {
    if (!settings.privateMode) storage.rememberLanguage(code)
    update({ [side]: code })
  }

  function swapLanguages() {
    if (sourceLanguage === 'auto' || sourceLanguage === targetLanguage) return
    if (!settings.privateMode) {
      storage.rememberLanguage(targetLanguage)
      storage.rememberLanguage(sourceLanguage)
    }
    update({ sourceLanguage: targetLanguage, targetLanguage: sourceLanguage })
  }

  useEffect(() => {
    if (historyConsent())
      void setHistoryPrivacy(storage.settings().privateMode).catch(() =>
        setToast({ key: 'historyErrorNotice', error: true }),
      )
    const failed = () => setToast({ key: 'historyErrorNotice', error: true })
    window.addEventListener('qt-history-error', failed)
    return () => window.removeEventListener('qt-history-error', failed)
  }, [])
  useAppearance(settings.theme, settings.locale)
  useEffect(() => {
    // Normalize legacy history preferences once. Never echo another window's settings back to it.
    if (!storage.normalizeExistingSettings()) setToast({ key: 'saveError', error: true })
  }, [])
  useEffect(() => {
    if (guide || !returnFocus.current) return
    const selector = returnFocus.current === 'editor' ? '.source-pane textarea' : '.setup-open'
    document.querySelector<HTMLElement>(selector)?.focus()
    returnFocus.current = null
  }, [guide])
  useEffect(() => {
    return storage.observePreferences((key) => {
      if (key === 'models' || key === 'all') {
        const next = storage.models()
        if (!sameModels(next, models)) {
          setModels(next)
          if (
            settings.providerMode === 'byok' &&
            changesActiveModel(models, next, settings.translationMode)
          )
            resetResult()
          if (key === 'models') setToast({ key: 'modelsChanged', error: false })
        }
        if (key === 'models') return
      }
      if (key === 'settings' || key === 'all') {
        const next = storage.settings()
        if (changesTranslation(settings, next)) resetResult()
        setSettings(next)
      }
      if (key !== 'settings') resetResult()
      if (key === 'styles' || key === 'all') setStyles(storage.styles())
      if (key === 'glossary' || key === 'all') setGlossary(storage.glossary())
      // Never commit an older setup draft over choices made in a second window.
      if (guide) {
        setGuide(null)
        setToast({ key: 'setupSynced', error: false })
      }
    })
  }, [resetResult, settings, guide, models])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  function update(next: Partial<AppSettings>, errorKey: CopyKey = 'saveError') {
    if (next.providerMode !== undefined) next = { ...next, customId: undefined }
    if (next.privateMode !== undefined && next.privateMode !== settings.privateMode)
      invalidateHistoryPrivacy(next.privateMode)
    const updated = { ...settings, ...next }
    if (!storage.saveSettings(updated)) {
      setToast({ key: errorKey, error: true })
      if (
        (next.providerMode !== undefined || 'customId' in next) &&
        errorKey !== 'setupStorageError'
      )
        return
    }
    if (changesTranslation(settings, next)) resetResult()
    setSettings(updated)
    return true
  }
  async function saveModels(next: ModelSelection, signal: AbortSignal) {
    const outcome = await storage.saveModels(next, models, signal)
    if (!signal.aborted && outcome !== 'failed') {
      const selection = outcome === 'saved' ? next : storage.models()
      setModels(selection)
      if (changesActiveModel(models, selection, translationMode)) resetResult()
      setToast({ key: outcome === 'saved' ? 'modelsSuccess' : 'modelsChanged', error: false })
    }
    return outcome
  }
  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setToast({ key: 'copiedToast', error: false })
    } catch {
      setToast({ key: 'copyError', error: true })
    }
  }
  function openPrevious(item: HistoryItem) {
    draftRevision.current++
    setResultOnly(false)
    update({ sourceLanguage: item.sourceLanguage, targetLanguage: item.targetLanguage })
    showHistory(item)
    setView('translate')
  }
  function saveStyles(next: TranslationStyle[], selected: string, success: CopyKey) {
    try {
      parseStyles(next)
    } catch {
      setToast({ key: 'rulesInvalid', error: true })
      return
    }
    if (!storage.saveStyles(next)) {
      setToast({ key: 'saveError', error: true })
      return
    }
    resetResult()
    setStyles(next)
    update({ defaultStyleId: selected })
    setStyleModal(null)
    setToast({ key: success, error: false })
  }
  function saveGlossary(next: GlossaryTerm[]) {
    try {
      parseTerms(next)
    } catch {
      setToast({ key: 'rulesInvalid', error: true })
      return
    }
    if (!storage.saveGlossary(next)) {
      setToast({ key: 'saveError', error: true })
      return
    }
    resetResult()
    setGlossary(next)
  }
  function navigate(next: View) {
    if (next !== 'translate') cancel()
    if (next === 'documents') setDocumentsVisited(true)
    setView(next)
  }
  if (guide) {
    return (
      <SetupGuide
        route={route}
        settings={settings}
        styles={enabled}
        glossary={glossary}
        firstRun={guide === 'first'}
        onClose={() => {
          returnFocus.current = 'guide'
          setGuide(null)
        }}
        onFinish={(preferences) => {
          update(preferences, 'setupStorageError')
          returnFocus.current = 'editor'
          setGuide(null)
          setView('translate')
        }}
      />
    )
  }
  return (
    <div
      className={view === 'history' || view === 'privacy' ? 'app-shell history-shell' : 'app-shell'}
    >
      <aside className={sidebarOpen ? 'sidebar' : 'sidebar sidebar-collapsed'}>
        <div className="brand-row">
          <div className="brand-mark">
            <Sparkles size={18} />
          </div>
          {sidebarOpen && (
            <>
              <div className="brand-copy">
                <strong>{t(locale, 'appName')}</strong>
              </div>
              <button
                className="icon-button sidebar-close"
                onClick={() => setSidebarOpen(false)}
                aria-label={t(locale, 'closeSidebar')}
              >
                <PanelLeftClose size={18} />
              </button>
            </>
          )}
        </div>
        {!sidebarOpen ? (
          <button
            className="icon-button sidebar-open"
            onClick={() => setSidebarOpen(true)}
            aria-label={t(locale, 'openSidebar')}
          >
            <Menu size={19} />
          </button>
        ) : (
          <>
            <button
              className="new-translation"
              onClick={() => {
                changeSource('')
                setResultOnly(false)
                navigate('translate')
              }}
            >
              <Plus size={17} />
              {t(locale, 'newTranslation')}
            </button>
            {navGroups.map(({ label, items }) => (
              <div className="nav-group" key={label}>
                {items.map(([id, Icon]) => (
                  <button
                    key={id}
                    className={view === id ? 'nav-item active' : 'nav-item'}
                    onClick={() => navigate(id)}
                    aria-label={t(locale, id)}
                    aria-current={view === id ? 'page' : undefined}
                  >
                    <Icon size={18} />
                    {t(locale, id)}
                  </button>
                ))}
              </div>
            ))}
            <div className="sidebar-spacer" />
            <button
              className={view === 'privacy' ? 'nav-item active' : 'nav-item'}
              onClick={() => navigate('privacy')}
            >
              <ShieldCheck size={18} />
              {t(locale, 'privacy')}
            </button>
            <button
              className={
                view === 'settings' ? 'nav-item settings-link active' : 'nav-item settings-link'
              }
              onClick={() => navigate('settings')}
            >
              <Settings size={18} />
              {t(locale, 'settings')}
            </button>
            <div className="sidebar-user">
              <span
                role="img"
                aria-label={t(
                  locale,
                  savingHistory && !settings.privateMode ? 'historyActive' : 'historyPaused',
                )}
                title={t(
                  locale,
                  savingHistory && !settings.privateMode ? 'historyActive' : 'historyPaused',
                )}
              >
                <LockKeyhole size={14} aria-hidden />
              </span>
              <div>
                <span>
                  {t(locale, 'version')} {version}
                </span>
              </div>
            </div>
          </>
        )}
      </aside>
      <main
        className={
          view === 'translate' || view === 'image' || view === 'screen'
            ? 'main-content workspace'
            : 'main-content'
        }
      >
        <header className="topbar">
          <div className="breadcrumb">
            <strong>{t(locale, view)}</strong>
          </div>
          <div className="top-actions">
            {desktopControls.supported && (
              <button
                className="status-chip"
                title={desktopControls.status?.activeShortcut || t(locale, 'quickTitle')}
                onClick={desktopControls.open}
              >
                <Zap size={14} />
                {t(locale, 'quickTitle')}
              </button>
            )}
            <button
              className="status-chip"
              onClick={() => setChoosing(true)}
              aria-haspopup="dialog"
              title={t(locale, 'switchService')}
            >
              <SlidersHorizontal size={14} />
              {custom ? (
                <span className="chat-chip">{profile?.config.name ?? t(locale, 'chatTitle')}</span>
              ) : (
                t(locale, connection.label)
              )}
            </button>
            {choosing && (
              <ServiceDialog
                settings={settings}
                profiles={catalog.profiles}
                models={models}
                purpose="default"
                onPick={({ profile, providerMode }) =>
                  update(profile ? { customId: profile.id } : { providerMode })
                }
                onClose={() => setChoosing(false)}
                onSettings={() => navigate('settings')}
              />
            )}
            <button
              className="locale-button"
              onClick={() => update({ locale: locale === 'vi' ? 'en' : 'vi' })}
              title={t(locale, 'language')}
            >
              {locale.toUpperCase()}
              <Languages size={16} />
            </button>
          </div>
        </header>
        <div className="page-wrap">
          {view === 'translate' && (
            <>
              <section className="page-heading">
                <div>
                  <h1>{t(locale, 'translateTitle')}</h1>
                  {!providerAvailable && <p className="chat-hint">{t(locale, providerHint)}</p>}
                </div>
              </section>
              <div className="translation-card">
                <div className="language-bar">
                  <LanguageSelector
                    locale={locale}
                    source
                    selectRef={sourceSelect}
                    privateMode={settings.privateMode}
                    value={sourceLanguage}
                    onSelect={(value) => selectLanguage('sourceLanguage', value)}
                  />
                  <button
                    className="swap-button"
                    disabled={sourceLanguage === 'auto' || sourceLanguage === targetLanguage}
                    title={t(locale, sourceLanguage === 'auto' ? 'swapHint' : 'swap')}
                    aria-label={t(locale, 'swap')}
                    onClick={swapLanguages}
                  >
                    <ArrowLeftRight size={17} />
                  </button>
                  <LanguageSelector
                    locale={locale}
                    privateMode={settings.privateMode}
                    value={targetLanguage}
                    onSelect={(value) => selectLanguage('targetLanguage', value)}
                  />
                </div>
                {uncertain && (
                  <div className="source-question" role="status">
                    <CircleHelp size={19} aria-hidden />
                    <div>
                      <strong>{t(locale, 'sourceUnsure')}</strong>
                      <span>{t(locale, 'sourceReview')}</span>
                    </div>
                    <button
                      type="button"
                      className="outline-button"
                      onClick={() => sourceSelect.current?.focus()}
                    >
                      {t(locale, 'sourceChoose')}
                    </button>
                  </div>
                )}
                <div className={resultOnly ? 'editor-grid editor-result-only' : 'editor-grid'}>
                  <div className="editor-pane source-pane" hidden={resultOnly}>
                    <div className="pane-top">
                      <span className="pane-caption">{t(locale, 'source')}</span>
                      <div className="pane-actions">
                        <button className="pane-action" onClick={pasteSource}>
                          <Clipboard size={14} aria-hidden />
                          {t(locale, 'pasteText')}
                        </button>
                        <button
                          className="pane-action"
                          disabled={!sourceText}
                          onClick={() => copyText(sourceText)}
                        >
                          <Copy size={14} aria-hidden />
                          {t(locale, 'copySource')}
                        </button>
                        <button
                          className="pane-action"
                          disabled={!sourceText}
                          onClick={() => changeSource('')}
                        >
                          {t(locale, 'clear')}
                          <X size={14} aria-hidden />
                        </button>
                      </div>
                    </div>
                    <textarea
                      ref={sourceEditor}
                      aria-label={t(locale, 'source')}
                      value={sourceText}
                      maxLength={MAX_TEXT_LENGTH}
                      onChange={(e) => changeSource(e.target.value)}
                      placeholder={t(locale, 'sourcePlaceholder')}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    <div className="pane-footer">
                      <span className="char-count">
                        {sourceText.length.toLocaleString(locale)} /{' '}
                        {MAX_TEXT_LENGTH.toLocaleString(locale)} {t(locale, 'characters')}
                      </span>
                      {detectedSource && (
                        <span className="detected-pill">
                          {t(locale, 'detected')} {getLanguage(detectedSource, locale)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="editor-pane result-pane" aria-live="polite">
                    <div className="pane-top">
                      <span className="pane-caption">
                        {t(
                          locale,
                          output?.source === 'history'
                            ? 'oldResult'
                            : output?.source === 'mock'
                              ? 'mockResult'
                              : output?.source === 'byok'
                                ? 'geminiResult'
                                : 'result',
                        )}
                      </span>
                      <div className="pane-actions">
                        {!loading &&
                          output &&
                          output.source !== 'history' &&
                          output.inputType === 'text' && (
                            <TranslationTime locale={locale} value={output.elapsed} />
                          )}
                        {output && (
                          <button
                            className="pane-action"
                            onClick={() => copyText(output.value.translation)}
                          >
                            <Copy size={14} />
                            {t(locale, 'copy')}
                          </button>
                        )}
                        {(output || resultOnly) && (
                          <button
                            className="pane-action"
                            aria-pressed={resultOnly}
                            onClick={() => {
                              draftRevision.current++
                              setResultOnly(!resultOnly)
                            }}
                          >
                            {t(locale, resultOnly ? 'showBoth' : 'resultOnly')}
                          </button>
                        )}
                      </div>
                    </div>
                    {output && (
                      <div className="result-text">
                        {usedOther && (
                          <small className="origin-note">
                            {t(locale, 'onceResult')}{' '}
                            {output.source === 'chat'
                              ? output.profileName
                              : t(locale, providerCopy[output.source].label)}
                          </small>
                        )}
                        <span>{output.value.translation}</span>
                        {(output.source === 'byok' || output.source === 'managed-proxy') &&
                          output.value.warnings.length > 0 && (
                            <div className="gemini-warnings">
                              <strong>
                                {t(
                                  locale,
                                  output.source === 'byok' ? 'geminiWarnings' : 'proxyWarnings',
                                )}
                              </strong>
                              {output.value.warnings.map((warning, index) => (
                                <p key={index}>{warning}</p>
                              ))}
                            </div>
                          )}
                      </div>
                    )}
                    {loading ? (
                      <div className={output ? 'result-update' : 'loading-state'}>
                        <strong>
                          <TranslationProgress
                            locale={locale}
                            gemini={attempt?.source === 'byok'}
                            updating={!!output}
                          />
                        </strong>
                        <button className="text-button" onClick={cancel}>
                          {t(locale, 'cancel')}
                        </button>
                      </div>
                    ) : problem || cancelled ? (
                      <div className={output ? 'result-update' : 'empty-state'}>
                        {attempt && (
                          <small className="origin-note">
                            {attempt.source === 'chat'
                              ? attempt.name
                              : t(locale, providerCopy[attempt.source].label)}
                          </small>
                        )}
                        <p role={problem ? 'alert' : 'status'}>
                          {t(locale, problem ?? 'chatCancelled')}{' '}
                          {problem &&
                            attempt?.source === 'chat' &&
                            [
                              'chatTimeout',
                              'chatNetwork',
                              'chatGateway',
                              'chatShort',
                              'chatRefused',
                              'chatResponse',
                              'chatDown',
                            ].includes(problem) &&
                            t(locale, 'chatCharge')}
                        </p>
                        <RetryCountdown locale={locale} retryAt={retryAt} />
                        {problem && attempt?.source === 'chat' && attempt.revision && (
                          <ChatDiagnostics
                            locale={locale}
                            revision={attempt.revision}
                            problem={problem}
                          />
                        )}
                        {problem && attempt?.source === 'byok' && (
                          <Diagnostics locale={locale} problem={problem} />
                        )}
                        <div className="retry-actions">
                          <RetryService
                            settings={settings}
                            profiles={catalog.profiles}
                            models={models}
                            purpose="text"
                            failedId={failedId}
                            onPick={retryWith}
                            onSettings={() => navigate('settings')}
                          />
                          {canTranslate && (
                            <button className="text-button" onClick={translate}>
                              {t(
                                locale,
                                failedId && failedId !== defaultId
                                  ? 'retryDefault'
                                  : 'retryTranslation',
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    ) : output ? null : (
                      <div className="empty-state">
                        <span>{t(locale, 'emptyResult')}</span>
                      </div>
                    )}
                    {output && !loading && !problem && (
                      <div className="pane-actions result-actions">
                        <button
                          className="pane-action"
                          onClick={() => copyText(sourceText + '\n\n' + output.value.translation)}
                        >
                          {t(locale, 'copyBoth')}
                        </button>
                        <button
                          className="pane-action"
                          onClick={() => {
                            if (output.value.translation.length > MAX_TEXT_LENGTH) {
                              setToast({ key: 'replaceTooLong', error: true })
                              return
                            }
                            changeSource(output.value.translation)
                            setResultOnly(false)
                            requestAnimationFrame(() => sourceEditor.current?.focus())
                          }}
                        >
                          {t(locale, 'replaceSource')}
                        </button>
                        {canTranslate && (
                          <button className="pane-action" onClick={translate}>
                            {t(locale, usedOther ? 'retryDefault' : 'retryTranslation')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="translation-toolbar">
                  <TranslationControls
                    settings={settings}
                    styles={enabled}
                    styleId={style.id}
                    onUpdate={update}
                  />
                  <button className="translate-button" onClick={translate} disabled={!canTranslate}>
                    <Send size={16} />
                    {t(locale, 'translateNow')}
                  </button>
                </div>
              </div>
            </>
          )}
          {documentsVisited && (
            <div hidden={view !== 'documents'}>
              <DocumentView
                context={{ profile, settings, style, glossary, models }}
                styles={available}
                onUpdate={update}
              />
            </div>
          )}
          {view === 'image' && (
            <ImageView
              profiles={catalog.profiles}
              profile={profile}
              settings={settings}
              models={models}
              style={style}
              styles={available}
              onUpdate={update}
              glossary={glossary}
              onCopy={copyText}
              onSettings={() => navigate('settings')}
              onLanguage={selectLanguage}
            />
          )}
          {view === 'screen' && screenControls.supported && (
            <ScreenView
              models={models}
              profiles={catalog.profiles}
              settings={settings}
              styles={available}
              controls={screenControls}
              update={update}
              onSettings={() => navigate('settings')}
              onLanguage={selectLanguage}
            />
          )}
          {view === 'screen' && !screenControls.supported && (
            <section className="empty-card">
              <div className="empty-icon">
                <LayoutGrid size={24} />
              </div>
              <h1>{t(locale, 'screenTitle')}</h1>
              <p>{t(locale, 'screenHint')}</p>
              <span>{t(locale, 'screenAlternative')}</span>
              <button className="outline-button" onClick={() => navigate('translate')}>
                {t(locale, 'goToText')}
              </button>
            </section>
          )}
          {view === 'history' && (
            <HistoryView
              locale={locale}
              privateMode={settings.privateMode}
              onOpen={openPrevious}
              onCleared={() => {
                if (output?.source === 'history') changeSource('')
              }}
              onCopy={copyText}
            />
          )}
          {view === 'privacy' && (
            <PrivacyView
              settings={settings}
              onUpdate={update}
              onHistory={() => navigate('history')}
              onSettings={() => navigate('settings')}
            />
          )}
          {view === 'settings' && (
            <SettingsView
              catalog={catalog}
              desktopControls={desktopControls}
              controls={screenControls}
              preferences={{ current: models, save: saveModels }}
              settings={settings}
              onUpdate={update}
              hint={providerHint}
              onSetup={() => setGuide('review')}
            />
          )}
          {view === 'styles' && (
            <StylesView
              locale={locale}
              styles={available}
              activeStyleId={style.id}
              glossary={glossary}
              onGlossaryChange={saveGlossary}
              onStylesChange={(next) =>
                saveStyles(
                  next,
                  next.find((s) => s.id === style.id && s.isEnabled)?.id ??
                    next.find((s) => s.isEnabled)!.id,
                  'styleSaved',
                )
              }
              onSelect={(defaultStyleId) => update({ defaultStyleId })}
              onNew={() => setStyleModal('new')}
              onEdit={setStyleModal}
              onDuplicate={(item) =>
                setStyleModal({
                  ...item,
                  id: newId('style'),
                  name: (item.name + ' ' + t(locale, 'copySuffix')).slice(0, 60),
                  isBuiltIn: false,
                  createdAt: new Date().toISOString(),
                })
              }
              onDelete={(item) => {
                const next = available.filter((s) => s.id !== item.id)
                saveStyles(
                  next,
                  item.id === style.id ? (next[0]?.id ?? builtInStyles[0].id) : style.id,
                  'styleDeleted',
                )
              }}
            />
          )}
        </div>
      </main>
      {styleModal && (
        <StyleModal
          locale={locale}
          initial={styleModal === 'new' ? undefined : styleModal}
          onClose={() => setStyleModal(null)}
          onSave={(item) =>
            saveStyles(
              available.some((s) => s.id === item.id)
                ? available.map((s) => (s.id === item.id ? item : s))
                : [...available, item],
              item.id,
              'styleSaved',
            )
          }
        />
      )}
      {toast && (
        <div
          role={toast.error ? 'alert' : 'status'}
          className={toast.error ? 'toast toast-error' : 'toast'}
        >
          {t(locale, toast.key)}
        </div>
      )}
    </div>
  )
}

function SettingsView({
  catalog,
  desktopControls,
  controls,
  preferences,
  settings,
  onUpdate,
  hint,
  onSetup,
}: {
  catalog: Profiles
  desktopControls: DesktopControls
  controls: ScreenControls
  preferences: ModelPreferences
  settings: AppSettings
  onUpdate: (next: Partial<AppSettings>) => void
  hint: CopyKey
  onSetup: () => void
}) {
  const { locale, theme } = settings
  return (
    <div className="subpage">
      <section className="page-heading">
        <h1>{t(locale, 'settings')}</h1>
        <button className="outline-button setup-open" onClick={onSetup}>
          <BookOpen size={16} aria-hidden />
          {t(locale, 'setupGuide')}
        </button>
      </section>
      <div className="settings-grid">
        <ProviderSettings
          catalog={catalog}
          settings={settings}
          preferences={preferences}
          hint={hint}
          onUpdate={onUpdate}
        />
        <section className="settings-section">
          <div className="settings-section-heading">
            <Sun size={18} />
            <h2>{t(locale, 'preferences')}</h2>
          </div>
          <SettingRow label={t(locale, 'language')}>
            <select
              aria-label={t(locale, 'language')}
              value={locale}
              onChange={(e) => onUpdate({ locale: e.target.value as Locale })}
            >
              <option value="vi">{t(locale, 'viName')}</option>
              <option value="en">{t(locale, 'enName')}</option>
            </select>
          </SettingRow>
          <SettingRow label={t(locale, 'theme')}>
            <div className="theme-buttons">
              {(['light', 'dark', 'system'] as const).map((value) => (
                <button
                  key={value}
                  className={theme === value ? 'active' : ''}
                  aria-pressed={theme === value}
                  onClick={() => onUpdate({ theme: value })}
                >
                  {value === 'light' ? (
                    <Sun size={14} />
                  ) : value === 'dark' ? (
                    <Moon size={14} />
                  ) : (
                    <LayoutGrid size={14} />
                  )}
                  {t(locale, value)}
                </button>
              ))}
            </div>
          </SettingRow>
        </section>
        {controls.supported && (
          <>
            <ScreenSettings settings={settings} controls={controls} update={onUpdate} />
            <DesktopSettings controls={desktopControls} locale={locale} />
          </>
        )}
        <div className="about-card">
          <ShieldCheck size={21} />
          <div>
            <strong>
              {settings.privateMode && t(locale, 'privateMode') + ' · '}
              {t(
                locale,
                historyConsent() && !settings.privateMode ? 'historyActive' : 'historyPaused',
              )}
            </strong>
            <p>{t(locale, 'historyEnableHint')}</p>
          </div>
        </div>
        <div className="about-card">
          <div className="about-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <strong>{t(locale, 'about')}</strong>
            <p>
              {t(locale, 'version')} {version}
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <strong>{label}</strong>
      {children}
    </div>
  )
}
