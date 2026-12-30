import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, X } from 'lucide-react'
import { useLocalGeminiKey } from './application/useGeminiConnection'
import { chatModel, type ChatProfile } from './domain/chat'
import { connectionId, connections, serviceId, type Destination } from './domain/connections'
import { modelRoute, type ModelSelection } from './domain/geminiModels'
import { nativeCredentialPort } from './infrastructure/credentials'
import { providerCopy, t } from './i18n'
import { createTranslationProvider, proxyOrigin } from './provider'
import type { AppSettings } from './types'
import './switch.css'

type Props = {
  settings: AppSettings
  profiles: ChatProfile[]
  models: ModelSelection | null
  purpose: 'default' | 'text' | 'quick' | 'image' | 'screen'
  failedId?: string
  onPick: (destination: Destination) => void
  onSettings?: () => void
}

export function ServiceDialog({
  settings,
  profiles,
  models,
  purpose,
  failedId,
  onPick,
  onClose,
  onSettings,
}: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { locale, providerMode, translationMode } = settings
  const once = purpose !== 'default'
  const selected = once ? (failedId ?? serviceId(settings)) : serviceId(settings)
  const title = t(locale, once ? 'switchRetry' : 'switchService')
  const credentials = nativeCredentialPort()
  // Quick may request a translation, but only main may query credential status.
  const checkGemini = once && purpose !== 'quick' && selected !== connectionId('byok') && !!models
  const { status } = useLocalGeminiKey(credentials, checkGemini, locale)
  useEffect(() => {
    ref.current?.showModal()
  }, [])

  const choices = [
    ...profiles.map((profile) => ({
      id: profile.id,
      label: profile.config.name,
      detail:
        profile.config.base +
        ' · ' +
        (chatModel(profile, translationMode === 'quality') || t(locale, 'chatNeedModel')),
      destination: { profile, providerMode },
      disabled: !profile.config.model,
    })),
    ...connections.map(({ mode, id, kind }) => {
      let detail = t(locale, kind)
      let disabled = false
      if (once) {
        if (mode === 'mock') disabled = true
        if (mode === 'managed-proxy') {
          disabled = !createTranslationProvider(mode)
          detail = disabled ? t(locale, 'unconfigured') : detail + ' · ' + proxyOrigin()
        }
        if (mode === 'byok') {
          const model =
            purpose === 'image'
              ? models?.imageModel
              : models && modelRoute(models, translationMode).model
          const unavailable = !model
            ? 'modelsInvalid'
            : !credentials
              ? 'byokHint'
              : checkGemini && status !== 'present'
                ? status
                : null
          disabled = !!unavailable
          detail = unavailable ? t(locale, unavailable) : detail + ' · ' + model
        }
      }
      return {
        id,
        label: t(locale, providerCopy[mode].label),
        detail,
        disabled,
        destination: { providerMode: mode },
      }
    }),
  ]

  return createPortal(
    <dialog ref={ref} className="switch-dialog" aria-label={title} onClose={onClose}>
      <header>
        <strong>{title}</strong>
        <button
          type="button"
          className="icon-button"
          aria-label={t(locale, 'cancel')}
          onClick={() => ref.current?.close()}
        >
          <X size={16} />
        </button>
      </header>
      <p>{t(locale, once ? 'onceNote' : 'switchNote')}</p>
      <div className="switch-options">
        {choices.map(({ id, label, detail, destination, disabled }) => (
          <button
            type="button"
            key={id}
            disabled={disabled || (once && id === selected)}
            aria-pressed={id === selected}
            onClick={() => {
              if (id !== selected) {
                if (once) {
                  const question = t(
                    locale,
                    purpose === 'image' || purpose === 'screen' ? 'onceOcrAsk' : 'onceAsk',
                  )
                  if (!window.confirm([question, label, detail].join('\n'))) return
                }
                onPick(destination)
              }
              ref.current?.close()
            }}
          >
            <strong>{label}</strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
      {onSettings && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            ref.current?.close()
            onSettings()
          }}
        >
          {t(locale, 'settings')}
        </button>
      )}
    </dialog>,
    document.body,
  )
}

export function RetryService(props: Props & { purpose: Exclude<Props['purpose'], 'default'> }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="text-button retry-service"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ArrowLeftRight size={14} aria-hidden />
        {t(props.settings.locale, 'switchRetry')}
      </button>
      {open && <ServiceDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}
