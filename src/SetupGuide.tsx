import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  KeyRound,
  Laptop,
  LockKeyhole,
  Server,
  ShieldCheck,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react'
import { version } from '../package.json'
import { useProxyConnection } from './application/useGeminiConnection'
import { defaultSettings, languages } from './data'
import { modelName, type ModelRoute } from './domain/geminiModels'
import { GeminiKeyPanel } from './GeminiKeyPanel'
import { languageOption, getStyleName, providerCopy, t } from './i18n'
import type { AppSettings, GlossaryTerm, Locale, ProviderMode, TranslationStyle } from './types'
import illustration from './setup-art.svg'
import './setup.css'

type Defaults = Pick<AppSettings, 'locale' | 'providerMode' | 'targetLanguage' | 'defaultStyleId'>
interface SetupProps {
  route: ModelRoute | null
  firstRun: boolean
  settings: AppSettings
  styles: TranslationStyle[]
  glossary: GlossaryTerm[]
  onFinish: (next: Defaults) => void
  onClose: () => void
}

const steps = ['setupFirst', 'connection', 'setupLast'] as const
const titles = ['setupWelcome', 'setupConnectionTitle', 'setupDefaultsTitle'] as const
const providers = [
  ['byok', 'setupByok', KeyRound],
  ['managed-proxy', 'setupProxy', Server],
  ['mock', 'setupMock', Laptop],
] as const
const targets = languages.filter((item) => item.code !== 'auto')

export function SetupGuide({
  route,
  firstRun,
  settings,
  styles,
  glossary,
  onFinish,
  onClose,
}: SetupProps) {
  const [step, setStep] = useState(0)
  const [locale, setLocale] = useState(settings.locale)
  const [providerMode, setProvider] = useState(settings.providerMode)
  const [targetLanguage, setTarget] = useState(() =>
    targets.some((item) => item.code === settings.targetLanguage)
      ? settings.targetLanguage
      : defaultSettings.targetLanguage,
  )
  const [defaultStyleId, setStyle] = useState(
    () => styles.find((item) => item.id === settings.defaultStyleId)?.id ?? styles[0].id,
  )
  const [keyReady, setKeyReady] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const last = step === steps.length - 1
  const canContinue = step !== 1 || providerMode !== 'byok' || keyReady
  useLayoutEffect(() => {
    heading.current?.focus()
  }, [step])
  useLayoutEffect(() => {
    const previous = document.documentElement.lang
    document.documentElement.lang = locale
    return () => {
      document.documentElement.lang = previous
    }
  }, [locale])
  const finish = (provider: ProviderMode) =>
    onFinish({ locale, providerMode: provider, targetLanguage, defaultStyleId })
  return (
    <main
      className="setup-page"
      lang={locale}
      aria-labelledby="setup-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing)
          return
        if (!firstRun) onClose()
        else if (step > 0) setStep(step - 1)
      }}
    >
      <div className="setup-window">
        <aside className="setup-rail" aria-label={t(locale, 'setupGuide')}>
          <div className="setup-brand">
            <span className="brand-mark">
              <Sparkles size={19} aria-hidden />
            </span>
            {t(locale, 'appName')}
          </div>
          <img className="setup-art" src={illustration} alt="" />
          <ol className="setup-steps">
            {steps.map((label, index) => (
              <li
                key={label}
                aria-current={index === step ? 'step' : undefined}
                className={index < step ? 'complete' : undefined}
              >
                <span aria-hidden>{index < step ? <Check size={16} /> : index + 1}</span>
                {t(locale, label)}
              </li>
            ))}
          </ol>
          <small>
            {t(locale, 'version')} {version}
          </small>
        </aside>
        <section className="setup-content">
          <header>
            <span className="setup-count">{t(locale, 'setupStep', { step: step + 1 })}</span>
            {!firstRun && (
              <button
                type="button"
                className="icon-button"
                onClick={onClose}
                aria-label={t(locale, 'setupClose')}
                title={t(locale, 'setupClose')}
              >
                <X size={19} aria-hidden />
              </button>
            )}
          </header>
          <h1 ref={heading} tabIndex={-1} id="setup-title">
            {t(locale, titles[step])}
          </h1>
          {step === 0 && (
            <>
              <p className="setup-subtitle">{t(locale, 'setupIntro')}</p>
              <fieldset className="setup-choices setup-locale">
                <legend>{t(locale, 'language')}</legend>
                {(['vi', 'en'] as const).map((language) => (
                  <label key={language} lang={language}>
                    <input
                      type="radio"
                      name="locale"
                      value={language}
                      checked={locale === language}
                      onChange={() => setLocale(language)}
                    />
                    <span aria-hidden className="setup-initials">
                      {language.toUpperCase()}
                    </span>
                    {t(locale, language === 'vi' ? 'viName' : 'enName')}
                  </label>
                ))}
              </fieldset>
              <p className="setup-tip">{t(locale, firstRun ? 'setupReopen' : 'setupReview')}</p>
            </>
          )}
          {step === 1 && (
            <>
              <fieldset
                className="setup-choices setup-providers"
                aria-label={t(locale, 'provider')}
              >
                {providers.map(([mode, hint, Icon]) => (
                  <label key={mode}>
                    <input
                      type="radio"
                      name="provider"
                      value={mode}
                      checked={providerMode === mode}
                      onChange={() => setProvider(mode)}
                      aria-label={t(locale, providerCopy[mode].label)}
                    />
                    <Icon size={19} aria-hidden />
                    <strong>{t(locale, providerCopy[mode].label)}</strong>
                    <small>{t(locale, hint)}</small>
                  </label>
                ))}
              </fieldset>
              {providerMode === 'byok' ? (
                <GeminiKeyPanel route={route} locale={locale} onSetupReady={setKeyReady} />
              ) : providerMode === 'managed-proxy' ? (
                <ProxyCheck locale={locale} />
              ) : (
                <div className="setup-info">
                  <ShieldCheck aria-hidden size={20} />
                  <div>
                    <strong>{t(locale, 'setupMockLocal')}</strong>
                    <p>{t(locale, 'setupMockSample')}</p>
                  </div>
                </div>
              )}
            </>
          )}
          {last && (
            <>
              <p className="setup-subtitle">{t(locale, 'setupDefaultsHint')}</p>
              <div className="setup-defaults">
                <label>
                  {t(locale, 'targetLanguage')}
                  <select
                    aria-label={t(locale, 'targetLanguage')}
                    value={targetLanguage}
                    onChange={(event) => setTarget(event.target.value)}
                  >
                    {targets.map(({ code }) => (
                      <option key={code} value={code}>
                        {languageOption(code, locale)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t(locale, 'style')}
                  <select
                    aria-label={t(locale, 'style')}
                    value={defaultStyleId}
                    onChange={(event) => setStyle(event.target.value)}
                  >
                    {styles.map((item) => (
                      <option key={item.id} value={item.id}>
                        {getStyleName(item, locale)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <DataReview
                route={route}
                locale={locale}
                providerMode={providerMode}
                style={styles.find((item) => item.id === defaultStyleId) ?? styles[0]}
                glossary={glossary}
              />
            </>
          )}
          <div className="setup-privacy">
            <LockKeyhole size={15} aria-hidden />
            {t(locale, 'setupNoHistory')}
          </div>
          <footer>
            {step > 0 ? (
              <button type="button" className="outline-button" onClick={() => setStep(step - 1)}>
                <ArrowLeft size={16} aria-hidden />
                {t(locale, 'setupBack')}
              </button>
            ) : firstRun ? (
              <div className="setup-skip">
                <button type="button" className="text-button" onClick={() => finish('mock')}>
                  {t(locale, 'setupSkip')}
                </button>
                <small>{t(locale, 'setupSkipHint')}</small>
              </div>
            ) : (
              <button type="button" className="outline-button" onClick={onClose}>
                {t(locale, 'cancel')}
              </button>
            )}
            <button
              type="button"
              className="translate-button"
              disabled={!canContinue}
              onClick={() => (last ? finish(providerMode) : setStep(step + 1))}
            >
              {t(locale, last ? 'setupDone' : 'setupNext')}
              {last ? <Check size={17} aria-hidden /> : <ArrowRight size={17} aria-hidden />}
            </button>
          </footer>
        </section>
      </div>
    </main>
  )
}

function DataReview({
  route,
  locale,
  providerMode,
  style,
  glossary,
}: {
  locale: Locale
  providerMode: ProviderMode
  style: TranslationStyle
  glossary: GlossaryTerm[]
  route: ModelRoute | null
}) {
  const [expanded, setExpanded] = useState(false)
  const offline = providerMode === 'mock'
  const Icon = offline ? Laptop : Cloud
  return (
    <section className="setup-info" aria-label={t(locale, 'setupPrivacy')}>
      <Icon aria-hidden size={20} />
      <div className="setup-data">
        <div className="setup-data-heading">
          <strong>
            {t(locale, providerCopy[providerMode].label)}
            {providerMode === 'byok' && route && <small> · {modelName(route.model)}</small>}
          </strong>
          {!offline && (
            <button
              type="button"
              className="text-button"
              aria-expanded={expanded}
              aria-controls="setup-data-content"
              onClick={() => setExpanded(!expanded)}
            >
              {t(locale, expanded ? 'setupHide' : 'setupInspect')}
            </button>
          )}
        </div>
        <div id="setup-data-content">
          {offline ? (
            <p>
              {t(locale, 'mockHint')} {t(locale, 'setupMockLocal')}
            </p>
          ) : expanded ? (
            <div
              className="setup-data-list"
              tabIndex={0}
              role="region"
              aria-label={t(locale, 'setupIncluded')}
            >
              <strong>
                {t(locale, 'style')} · <bdi>{style.name}</bdi>
              </strong>
              <p dir="auto">{style.instructions}</p>
              <p>{t(locale, style.preserveFormatting ? 'setupKeepFormat' : 'setupFreeFormat')}</p>
              <strong>
                {t(locale, 'glossary')} ({glossary.length})
              </strong>
              {glossary.length ? (
                <ul>
                  {glossary.map(({ source, target }, index) => (
                    <li key={index}>
                      <bdi>{source}</bdi> → <bdi>{target}</bdi>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t(locale, 'setupEmptyTerms')}</p>
              )}
            </div>
          ) : (
            <>
              <p>
                {t(locale, providerMode === 'byok' ? 'setupGoogleData' : 'setupProxyData', {
                  count: glossary.length,
                })}
              </p>
              <p>{t(locale, 'setupLocalOnly')}</p>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

export function ProxyCheck({ locale }: { locale: Locale }) {
  const { test, cancel, result } = useProxyConnection()
  const message =
    result === 'unconfigured'
      ? 'setupProxyMissing'
      : result === 'unauthorized'
        ? 'setupProxyAuth'
        : result === 'unavailable'
          ? 'setupProxyOffline'
          : result
  const testing = result === 'setupProxyChecking'
  const error = result && !testing && result !== 'setupProxyReady' && result !== 'geminiCancelled'
  return (
    <section className="settings-section key-panel" aria-label={t(locale, 'proxyProvider')}>
      <div className="key-heading">
        <Server size={17} aria-hidden />
        <h2>{t(locale, 'proxyProvider')}</h2>
      </div>
      <p>{t(locale, 'setupProxyHint')}</p>
      <div className="gemini-check">
        <p id="proxy-check-hint">{t(locale, 'setupProxyTest')}</p>
        <button
          type="button"
          className="outline-button key-primary"
          aria-describedby="proxy-check-hint"
          onClick={testing ? cancel : test}
        >
          {testing ? <X size={15} aria-hidden /> : <Wifi size={15} aria-hidden />}
          {t(locale, testing ? 'cancel' : 'geminiTest')}
        </button>
      </div>
      {message && (
        <p
          className={result === 'setupProxyReady' ? 'gemini-connected' : undefined}
          role={error ? 'alert' : 'status'}
        >
          {t(locale, message)}
        </p>
      )}
    </section>
  )
}
