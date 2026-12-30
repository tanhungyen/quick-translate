import { TranslationControls } from './TranslationControls'
import { useAppearance } from './application/useAppearance'
import { builtInStyles } from './data'
import { useState, useEffect, type ReactNode } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Keyboard,
  LoaderCircle,
  ScanText,
  ScanLine,
  X,
} from 'lucide-react'
import type { ScreenControls } from './application/useScreen'
import { defaultShortcut, shortcutPrefixes, type ScreenResult } from './domain/screen'
import { listenResult, sendAction } from './infrastructure/screen'
import { languageOption, t, providerCopy, type CopyKey } from './i18n'
import { LanguageSelector } from './LanguageSelector'
import { RetryCountdown, TranslationProgress } from './TranslationProgress'
import { TranslationTime } from './TranslationTime'
import { RetryService } from './ServiceDialog'
import { serviceId } from './domain/connections'
import type { ChatProfile } from './domain/chat'
import type { ModelSelection } from './domain/geminiModels'
import type { AppSettings, TranslationStyle } from './types'
import './screen.css'

type Props = {
  settings: AppSettings
  controls: ScreenControls
  update: (next: Partial<AppSettings>) => void
}
function Keys({ value }: { value: string }) {
  return (
    <span className="screen-keys">
      {value.split('+').map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  )
}
export function ScreenSettings({ settings, controls, update }: Props) {
  const { locale, quickPopupEnabled } = settings
  const { active, register, keyIssue, saving } = controls
  const [draft, setDraft] = useState(settings.globalShortcut || defaultShortcut)
  const split = draft.lastIndexOf('+'),
    prefix = draft.slice(0, split),
    key = draft.slice(split + 1)
  return (
    <section className="settings-section screen-settings">
      <div className="settings-section-heading">
        <Keyboard size={18} />
        <h2>{t(locale, 'screenCaption')}</h2>
      </div>
      <div className="setting-row">
        <strong>{t(locale, 'screenShortcutSaved')}</strong>
        <div className="screen-tools">
          {active ? <Keys value={active} /> : t(locale, 'screenOff')}
          {active && (
            <button className="text-button" disabled={saving} onClick={() => void register('')}>
              {t(locale, 'screenDisable')}
            </button>
          )}
        </div>
      </div>
      <div className="setting-row">
        <strong>{t(locale, 'screenChoose')}</strong>
        <div className="screen-tools">
          <select
            disabled={saving}
            aria-label={t(locale, 'screenModifiers')}
            value={prefix}
            onChange={(e) => setDraft(e.target.value + '+' + key)}
          >
            {shortcutPrefixes.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <select
            disabled={saving}
            aria-label={t(locale, 'screenLetter')}
            value={key}
            onChange={(e) => setDraft(prefix + '+' + e.target.value)}
          >
            {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', (letter) => (
              <option key={letter}>{letter}</option>
            ))}
          </select>
          <button
            className="outline-button"
            disabled={saving || draft === active}
            onClick={() => void register(draft)}
          >
            {t(locale, 'save')}
          </button>
        </div>
      </div>
      {keyIssue && (
        <p className="screen-alert" role="alert">
          {t(locale, keyIssue)}
        </p>
      )}
      <div className="setting-row">
        <strong>{t(locale, 'screenWhere')}</strong>
        <select
          aria-label={t(locale, 'screenWhere')}
          value={quickPopupEnabled ? 'popup' : 'main'}
          onChange={(e) => update({ quickPopupEnabled: e.target.value === 'popup' })}
        >
          <option value="popup">{t(locale, 'screenPopup')}</option>
          <option value="main">{t(locale, 'screenMain')}</option>
        </select>
      </div>
    </section>
  )
}
function Result({
  value,
  open,
  cancel,
  retry,
  alternate,
  retryDefault,
  controls,
  clear,
}: {
  value: ScreenResult
  open?: () => void
  cancel: () => void
  retry: () => void
  alternate?: ReactNode
  retryDefault?: boolean
  controls?: ReactNode
  clear: () => void
}) {
  const { locale, provider, original, translation, preview, progress, problem } = value
  const [notice, setNotice] = useState<CopyKey>()
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), 2000)
    return () => clearTimeout(timer)
  }, [notice])
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('copiedToast')
    } catch {
      setNotice('copyError')
    }
  }
  return (
    <section className="screen-result">
      <header className="screen-tools">
        {open && (
          <>
            <ScanText size={18} />
            <strong>{t(locale, 'screenCaption')}</strong>
            <span>
              {languageOption(value.source, locale)} → {languageOption(value.target, locale)}
            </span>
          </>
        )}
        <button
          className="icon-button"
          title={t(locale, open ? 'closePanel' : 'clear')}
          aria-label={t(locale, open ? 'closePanel' : 'clear')}
          onClick={clear}
        >
          <X size={16} />
        </button>
      </header>
      <div className="screen-scroll">
        {preview && (
          <figure>
            <img alt={t(locale, 'screenPreview')} src={preview} />
          </figure>
        )}
        <div className="screen-output" aria-live="polite">
          <div className="screen-output-heading">
            <small>
              {provider === 'chat'
                ? (value.profileName ?? t(locale, 'chatTitle'))
                : t(locale, provider === 'mock' ? 'mockResult' : providerCopy[provider].label)}
            </small>
            <div className="pane-actions">
              {translation && <TranslationTime locale={locale} value={value.elapsed} />}
              {!open && translation && (
                <button className="pane-action" onClick={() => void copy(translation)}>
                  <Copy size={14} />
                  {t(locale, 'copy')}
                </button>
              )}
            </div>
          </div>
          {progress && (
            <p role="status" className="screen-tools">
              <LoaderCircle size={16} className="image-spinner" />
              {progress === 'translating' ? (
                <TranslationProgress locale={locale} gemini={provider === 'byok'} />
              ) : (
                t(locale, progress)
              )}
            </p>
          )}
          {problem === 'screenCanceled' ? (
            <p role="status">{t(locale, problem)}</p>
          ) : (
            problem && (
              <p className="screen-alert" role="alert">
                {t(locale, problem)}
              </p>
            )
          )}
          <RetryCountdown locale={locale} retryAt={value.retryAt} />
          {translation && (
            <p className="screen-translation" dir="auto">
              {translation}
            </p>
          )}
          {value.warnings?.map((warning, i) => (
            <p key={i}>{warning}</p>
          ))}
          {original && (
            <details>
              <summary>{t(locale, 'imageSourceRead')}</summary>
              <p dir="auto">{original}</p>
              <button className="pane-action" onClick={() => void copy(original)}>
                <Copy size={14} />
                {t(locale, 'copySource')}
              </button>
            </details>
          )}
        </div>
      </div>
      <footer className={open ? 'screen-tools' : 'translation-toolbar screen-toolbar'}>
        {controls}
        {open && (
          <button className="outline-button" onClick={open}>
            <ArrowUpRight size={15} />
            {t(locale, 'screenOpen')}
          </button>
        )}
        {notice && <span role="status">{t(locale, notice)}</span>}
        {progress ? (
          <button className="outline-button" onClick={cancel}>
            {t(locale, 'cancel')}
          </button>
        ) : problem ? (
          <>
            {alternate}
            <button className="outline-button" onClick={retry}>
              {t(locale, retryDefault ? 'retryDefault' : 'screenRetry')}
            </button>
          </>
        ) : (
          open &&
          translation && (
            <button className="translate-button" onClick={() => void copy(translation)}>
              {notice === 'copiedToast' ? <Check size={15} /> : <Copy size={15} />}
              {t(locale, 'copy')}
            </button>
          )
        )}
      </footer>
    </section>
  )
}
export function ScreenPopup() {
  const [result, setResult] = useState<ScreenResult>()
  const [failed, setFailed] = useState(false)
  useAppearance(result?.theme ?? 'system', result?.locale ?? 'vi')
  useEffect(() => {
    let closed = false,
      off: (() => void) | undefined
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') void sendAction('close')
    }
    window.addEventListener('keydown', escape)
    void listenResult((value) => {
      if (closed) return
      setResult(value)
    })
      .then((dispose) => {
        if (closed) dispose()
        else {
          off = dispose
          return sendAction('ready')
        }
      })
      .catch(() => {
        if (!closed) setFailed(true)
      })
    return () => {
      closed = true
      off?.()
      window.removeEventListener('keydown', escape)
    }
  }, [])
  return (
    <main className="screen-popup">
      {result ? (
        <Result
          value={result}
          open={() => void sendAction('open')}
          cancel={() => void sendAction('cancel')}
          retry={() => void sendAction('retry')}
          clear={() => void sendAction('close')}
        />
      ) : failed ? (
        <p role="alert">
          {t(document.documentElement.lang === 'en' ? 'en' : 'vi', 'screenPopupFailed')}
        </p>
      ) : (
        <LoaderCircle className="image-spinner" />
      )}
    </main>
  )
}
export function ScreenView({
  controls,
  settings,
  profiles = [],
  styles = builtInStyles,
  models = null,
  update,
  onSettings,
  onLanguage,
}: Props & {
  styles?: TranslationStyle[]
  profiles?: ChatProfile[]
  models?: ModelSelection | null
  onSettings: () => void
  onLanguage: (side: 'sourceLanguage' | 'targetLanguage', code: string) => void
}) {
  const { locale, privateMode, sourceLanguage, targetLanguage } = settings
  const { result, selecting, start, issue, keyIssue, active } = controls
  const toolbar = (
    <>
      <TranslationControls
        settings={settings}
        styles={styles}
        onUpdate={update}
        disabled={selecting || !!result?.progress}
      />
      <div className="screen-preferences">
        <div>
          <span>{t(locale, 'screenHotkey')}</span>
          <button className="text-button" onClick={onSettings}>
            {active ? <Keys value={active} /> : t(locale, 'screenOff')}
          </button>
        </div>
        <div>
          <div className="theme-buttons" role="group" aria-label={t(locale, 'screenWhere')}>
            {[true, false].map((isPopup) => (
              <button
                key={String(isPopup)}
                aria-pressed={settings.quickPopupEnabled === isPopup}
                className={settings.quickPopupEnabled === isPopup ? 'active' : ''}
                onClick={() => update({ quickPopupEnabled: isPopup })}
              >
                {t(locale, isPopup ? 'screenPopup' : 'screenMain')}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
  return (
    <section className="screen-page">
      <header className="screen-heading">
        <h1>{t(locale, 'screenTitle')}</h1>
      </header>
      <div className="screen-studio">
        <fieldset className="language-bar" disabled={selecting || !!result?.progress}>
          <LanguageSelector
            locale={locale}
            privateMode={privateMode}
            source
            autoLabel={t(locale, 'imageOcrAuto')}
            searchable={false}
            value={sourceLanguage}
            onSelect={(code) => onLanguage('sourceLanguage', code)}
          />
          <ArrowRight size={16} />
          <LanguageSelector
            locale={locale}
            privateMode={privateMode}
            value={targetLanguage}
            searchable={false}
            onSelect={(code) => onLanguage('targetLanguage', code)}
          />
        </fieldset>
        {(issue || keyIssue) && (
          <p className="screen-alert" role="alert">
            {t(locale, (issue ?? keyIssue)!)}
          </p>
        )}
        {result ? (
          <Result
            value={result}
            controls={toolbar}
            cancel={controls.cancel}
            retry={controls.retry}
            retryDefault={!!controls.failedId && controls.failedId !== serviceId(settings)}
            alternate={
              controls.retryWith && (
                <RetryService
                  settings={settings}
                  profiles={profiles}
                  models={models}
                  purpose="screen"
                  failedId={controls.failedId}
                  onPick={controls.retryWith}
                />
              )
            }
            clear={controls.clear}
          />
        ) : (
          <div className="screen-guide">
            <div className="screen-illustration" aria-hidden>
              <ScanText size={60} strokeWidth={1.2} />
            </div>
            <h2>{t(locale, 'screenInstructions')}</h2>
            <p>{t(locale, 'screenAdjust')}</p>
            <button className="translate-button" disabled={selecting} onClick={() => void start()}>
              <ScanLine size={17} />
              {t(locale, selecting ? 'screenSelect' : 'screenCapture')}
            </button>
            <div className="screen-hints">
              <span>
                <kbd>Enter</kbd>
                {t(locale, 'screenConfirm')}
              </span>
              <span>
                <kbd>Esc</kbd>
                {t(locale, 'cancel')}
              </span>
            </div>
          </div>
        )}
        {!result && <div className="translation-toolbar screen-toolbar">{toolbar}</div>}
      </div>
    </section>
  )
}
