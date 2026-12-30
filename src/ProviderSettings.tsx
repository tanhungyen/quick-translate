import { ChatSettings } from './ChatSettings'
import type { Profiles } from './application/useProfiles'
import type { ChatConfig } from './domain/chat'
import { Plus } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { CheckCircle2, Server, KeyRound, Laptop, Activity, SlidersHorizontal } from 'lucide-react'
import { connections, providerForId, connectionId } from './domain/connections'
import { snapshot, observe, clearDiagnostic } from './application/diagnostics'
import { providerCopy, t, type CopyKey } from './i18n'
import type { AppSettings, Locale } from './types'
import { GeminiKeyPanel } from './GeminiKeyPanel'
import { RetryCountdown } from './TranslationProgress'
import { ProxyCheck } from './SetupGuide'
import type { ModelPreferences } from './ModelSettings'
import { modelRoute, modelName } from './domain/geminiModels'
import './providers.css'

const icons = { byok: KeyRound, 'managed-proxy': Server, mock: Laptop }
const phases = {
  check: 'diagText',
  test: 'diagTest',
  translate: 'diagText',
  translateImage: 'diagImage',
  list: 'diagModels',
  validate: 'diagVerify',
  probe: 'diagSample',
} as const

export function Diagnostics({ locale, problem }: { locale: Locale; problem?: CopyKey }) {
  const info = useSyncExternalStore(observe, snapshot)
  if (problem && (!info || info.error !== problem)) return null
  const ms = (count: number) => t(locale, 'diagTime', { count })
  const uncertain =
    info?.generation && info.error && (!info.status || info.status >= 500 || info.status === 408)
  return (
    <details className="service-diag" open={problem ? true : undefined}>
      <summary>
        <Activity size={15} aria-hidden /> {t(locale, 'diagHeader')}
        {info?.status && (
          <b>
            {t(locale, 'diagHttp')} {info.status}
          </b>
        )}
      </summary>
      {info ? (
        <>
          <dl>
            <div>
              <dt>{t(locale, 'diagOperation')}</dt>
              <dd>{t(locale, phases[info.action])}</dd>
            </div>
            <div>
              <dt>{t(locale, 'checkStage')}</dt>
              <dd>{ms(info.checkMs)}</dd>
            </div>
            <div>
              <dt>{t(locale, 'metadataCount')}</dt>
              <dd>{info.checks}</dd>
            </div>
            <div>
              <dt>{t(locale, 'generationStage')}</dt>
              <dd>{info.generation ? ms(info.generationMs) : t(locale, 'notSent')}</dd>
            </div>
            {info.headersMs != null && (
              <div>
                <dt>{t(locale, 'timeToHeaders')}</dt>
                <dd>{ms(info.headersMs)}</dd>
              </div>
            )}
          </dl>
          {info.modelCached && <p>{t(locale, 'modelCheckReused')}</p>}
          {info.error && !problem && <p>{t(locale, info.error)}</p>}
          {!problem && <RetryCountdown locale={locale} retryAt={info.retryAt} />}
          {uncertain && <p>{t(locale, 'chargeWarning')}</p>}
          <small>
            {t(locale, 'diagCode')} · {info.id.slice(0, 10)}
          </small>
          <footer>
            {t(locale, 'diagScope')}
            <button className="text-button" onClick={clearDiagnostic}>
              {t(locale, 'diagClear')}
            </button>
          </footer>
        </>
      ) : (
        <p>{t(locale, 'diagNone')}</p>
      )}
    </details>
  )
}

export function ProviderSettings({
  catalog,
  settings,
  hint,
  preferences,
  onUpdate,
}: {
  catalog: Profiles
  settings: AppSettings
  hint: CopyKey
  preferences: ModelPreferences
  onUpdate: (patch: Partial<AppSettings>) => void
}) {
  const { locale, providerMode } = settings
  const current = settings.customId ?? connectionId(providerMode)
  const [selection, setSelection] = useState<string>(current)
  const [initial, setInitial] = useState<ChatConfig>()
  const [previous, setPrevious] = useState(current)
  if (previous !== current) {
    setPrevious(current)
    setSelection(current)
  }
  const selected = providerForId(selection)
  const profile = catalog.profiles.find((p) => p.id === selection)
  const pick = (id: string) => {
    setInitial(undefined)
    setSelection(id || current)
  }
  const route = preferences.current && modelRoute(preferences.current, settings.translationMode)
  return (
    <section className="settings-section services" aria-labelledby="services-title">
      <div className="settings-section-heading">
        <SlidersHorizontal size={18} />
        <h2 id="services-title">{t(locale, 'providerTitle')}</h2>
        {catalog.supported && (
          <button
            disabled={catalog.busy}
            className="outline-button chat-add"
            onClick={() => pick('new')}
          >
            <Plus size={15} />
            {t(locale, 'chatAdd')}
          </button>
        )}
      </div>
      <div className="services-layout">
        <div className="service-list">
          <p>{t(locale, 'servicePreview')}</p>
          <small className="current-service">
            {t(locale, 'defaultService')} ·{' '}
            {settings.customId
              ? (catalog.profiles.find((p) => p.id === current)?.config.name ??
                t(locale, 'chatTitle'))
              : t(locale, providerCopy[providerMode].label)}
          </small>
          {connections.map(({ id, mode, kind }) => {
            const Icon = icons[mode]
            return (
              <button
                key={id}
                type="button"
                aria-pressed={mode === selected}
                disabled={catalog.busy}
                onClick={() => pick(id)}
              >
                <Icon size={18} aria-hidden />
                <span>
                  <strong>{t(locale, providerCopy[mode].label)}</strong>
                  <small>{t(locale, kind)}</small>
                  {id === current && (
                    <b>
                      <CheckCircle2 size={13} />
                      {t(locale, 'defaultService')}
                    </b>
                  )}
                </span>
              </button>
            )
          })}
          {catalog.profiles.map((p) => (
            <button
              key={p.id}
              disabled={catalog.busy}
              aria-pressed={selection === p.id}
              onClick={() => pick(p.id)}
            >
              <Server size={18} />
              <span>
                <strong>{p.config.name}</strong>
                <small>{p.config.model || t(locale, 'chatNeedModel')}</small>
                {current === p.id && (
                  <b>
                    <CheckCircle2 size={13} />
                    {t(locale, 'defaultService')}
                  </b>
                )}
              </span>
            </button>
          ))}
        </div>
        <div className="service-detail">
          {catalog.error && <p role="alert">{t(locale, catalog.error)}</p>}
          {(catalog.error || settings.customId || profile) && (
            <button
              disabled={catalog.busy}
              className="text-button chat-reload"
              onClick={() => void catalog.edit({ action: 'list' })}
            >
              {t(locale, 'chatReload')}
            </button>
          )}
          <div className="service-picker">
            <label>
              {t(locale, 'provider')}
              <select
                disabled={catalog.busy}
                value={selection}
                aria-label={t(locale, 'provider')}
                onChange={(e) => {
                  pick(e.target.value)
                }}
              >
                {connections.map(({ id, mode }) => (
                  <option key={id} value={id}>
                    {t(locale, providerCopy[mode].label)}
                  </option>
                ))}
                {catalog.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.config.name}
                  </option>
                ))}
                {selection === 'new' && <option value="new">{t(locale, 'chatAdd')}</option>}
              </select>
            </label>
            {selected && current !== selection && (
              <button
                className="outline-button"
                onClick={() => onUpdate({ providerMode: selected })}
              >
                {t(locale, 'chooseDefault')}
              </button>
            )}
          </div>
          {selected ? (
            <>
              <p>
                {t(
                  locale,
                  selection === current
                    ? hint
                    : selected === 'byok'
                      ? 'geminiSettingsHint'
                      : providerCopy[selected].hint,
                )}
              </p>
              {selected === 'byok' ? (
                <>
                  {route && <strong className="service-model">{modelName(route.model)}</strong>}
                  <GeminiKeyPanel locale={locale} preferences={preferences} route={route} />
                  <Diagnostics locale={locale} />
                </>
              ) : selected === 'managed-proxy' ? (
                <ProxyCheck locale={locale} />
              ) : (
                <div className="service-mock">
                  <Laptop size={28} />
                  <strong>{t(locale, 'setupMockLocal')}</strong>
                  <p>{t(locale, 'setupMockSample')}</p>
                </div>
              )}
            </>
          ) : profile || selection === 'new' ? (
            <ChatSettings
              key={profile?.revision ?? 'new'}
              initial={initial}
              locale={locale}
              profile={profile}
              catalog={catalog}
              active={current === selection}
              quality={settings.translationMode === 'quality'}
              pick={pick}
              duplicate={(draft) => {
                setInitial(draft)
                setSelection('new')
              }}
              activate={() => onUpdate({ customId: selection })}
            />
          ) : (
            !catalog.busy && <p>{t(locale, 'chatChanged')}</p>
          )}
        </div>
      </div>
    </section>
  )
}
