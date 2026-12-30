import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  Cpu,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
  Play,
  CircleCheck,
} from 'lucide-react'
import {
  defaultModels,
  choicesFor,
  modelName,
  modelRoute,
  priceDate,
  priceTier,
  sameModels,
  type ModelId,
  type ModelSelection,
} from './domain/geminiModels'
import { listModels, probeModel, verifyModels } from './infrastructure/geminiNative'
import { t, type CopyKey } from './i18n'
import { storage } from './storage'
import type { Locale, TranslationMode } from './types'
import './models.css'

const fields = [
  ['fastModel', 'fast', 'modelsFast', Zap],
  ['qualityModel', 'quality', 'modelsQuality', Sparkles],
  ['imageModel', 'image', 'modelsImage', ImageIcon],
] as const

type Task = 'list' | 'probe' | 'verify'
type Feedback = { message: CopyKey; error?: boolean; name?: string }
const progress = {
  list: 'modelsRefreshing',
  probe: 'modelsProbing',
  verify: 'modelsChecking',
} as const
const cancelled = {
  list: 'modelsStopList',
  probe: 'modelsStopSample',
  verify: 'modelsCancelled',
} as const

export interface ModelPreferences {
  current: ModelSelection | null
  save: (next: ModelSelection, signal: AbortSignal) => Promise<'saved' | 'changed' | 'failed'>
}

export function ModelSettings({
  locale,
  preferences,
  ready,
  onClose,
  onRefresh,
}: {
  locale: Locale
  preferences: ModelPreferences
  ready: boolean
  onClose: () => void
  onRefresh: () => void
}) {
  const { current, save } = preferences
  const [draft, setDraft] = useState(current ?? defaultModels)
  const [pending, setPending] = useState<Task | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [listed, setListed] = useState<ModelId[] | null>(null)
  const [stale, setStale] = useState(false)
  const [auto, setAuto] = useState(storage.refreshModelsOnOpen)
  const [sample, setSample] = useState<TranslationMode | null>(null)
  const [passed, setPassed] = useState<Partial<Record<TranslationMode, ModelId>>>({})
  const dialog = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)
  const origin = useRef<HTMLButtonElement | null>(null)
  const active = useRef<AbortController | null>(null)
  const dirty = !sameModels(current, draft)
  const busy = Boolean(pending)
  const pricing = new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    day: '2-digit',
    month: locale === 'vi' ? '2-digit' : 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(priceDate))
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => {
      active.current?.abort()
      active.current = null
      node.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (pending) cancelButton.current?.focus()
    else if (sample) confirm.current?.focus()
    else if (
      origin.current &&
      (returning.current ||
        document.activeElement === cancelButton.current ||
        document.activeElement === document.body)
    ) {
      returning.current = false
      const button = origin.current
      if (button.isConnected && !button.disabled) button.focus()
      else primary.current?.focus()
    }
  }, [feedback, pending, ready, sample])

  const run = useCallback(
    async (task: Task, work: (signal: AbortSignal) => Promise<Feedback | null>) => {
      if (!ready || active.current) return
      const controller = new AbortController()
      active.current = controller
      setFeedback(null)
      setSample(null)
      setPending(task)
      try {
        const result = await work(controller.signal)
        if (controller.signal.aborted) return
        setFeedback(result)
        if (
          result?.error &&
          ['geminiNoKey', 'geminiChanged', 'geminiVault', 'geminiKeyRejected'].includes(
            result.message,
          )
        ) {
          setListed(null)
          setPassed({})
          onRefresh()
        }
      } catch {
        if (!controller.signal.aborted) setFeedback({ message: 'geminiInvalidReply', error: true })
      } finally {
        if (active.current === controller) {
          active.current = null
          setPending(null)
        }
      }
    },
    [ready, onRefresh],
  )
  const refresh = useCallback(() => {
    origin.current = refreshButton.current
    return run('list', async (signal) => {
      const result = await listModels(signal)
      signal.throwIfAborted()
      if (!result.ok) {
        setStale(true)
        return { message: result.problem, error: true }
      }
      setStale(false)
      setListed(result.value)
      setPassed({})
      return result.value.length ? null : { message: 'modelsEmpty' }
    })
  }, [run])
  // Defer one microtask so the StrictMode mount rehearsal never dispatches a second GET.
  const opening = useRef(auto)
  useEffect(() => {
    if (!ready || !opening.current) return
    let mounted = true
    queueMicrotask(() => {
      if (mounted && opening.current) {
        opening.current = false
        void refresh()
      }
    })
    return () => {
      mounted = false
    }
  }, [ready, refresh])

  function cancel() {
    active.current?.abort()
    active.current = null
    if (pending) setFeedback({ message: cancelled[pending] })
    setPending(null)
  }
  function edit(next: ModelSelection) {
    setDraft(next)
    setSample(null)
    setFeedback(null)
  }
  function apply() {
    origin.current = primary.current
    void run('verify', async (signal) => {
      const result = await verifyModels(draft, signal)
      signal.throwIfAborted()
      if (!result.ok)
        return {
          message: result.problem,
          error: true,
          name: result.model && modelName(result.model),
        }
      if (!dirty) return { message: 'modelsVerified' }
      const status = await save(result.models, signal)
      signal.throwIfAborted()
      if (status === 'saved') {
        onClose()
        return null
      }
      return { message: status === 'changed' ? 'modelsChanged' : 'modelsFailed', error: true }
    })
  }
  function trySample(mode: TranslationMode) {
    const route = modelRoute(draft, mode)
    setPassed((old) => ({ ...old, [mode]: undefined }))
    void run('probe', async (signal) => {
      const result = await probeModel(route, signal)
      signal.throwIfAborted()
      const name = modelName(route.model) + ' · ' + t(locale, mode)
      if (!result.ok) return { message: result.problem, error: true, name }
      setPassed((old) => ({ ...old, [mode]: route.model }))
      return { message: 'modelsProbePassed', name }
    })
  }
  function back() {
    returning.current = true
    setSample(null)
  }
  return (
    <dialog
      className="model-dialog"
      ref={dialog}
      aria-labelledby="models-title"
      aria-describedby="models-intro"
      onCancel={(event) => {
        event.preventDefault()
        if (sample) back()
        else onClose()
      }}
    >
      <header>
        <span className="model-icon">
          <Cpu size={23} aria-hidden />
        </span>
        <div>
          <h2 id="models-title">{t(locale, 'modelsTitle')}</h2>
          <p id="models-intro">{t(locale, 'modelsIntro')}</p>
        </div>
        <button
          type="button"
          className="outline-button model-close"
          aria-label={t(locale, 'modelsClose')}
          onClick={onClose}
        >
          <X size={18} aria-hidden />
          {t(locale, 'closePanel')}
        </button>
      </header>
      <div className="model-tools">
        <button
          ref={refreshButton}
          className="outline-button"
          type="button"
          onClick={refresh}
          disabled={busy || !ready || !!sample}
        >
          <RefreshCw size={15} aria-hidden />
          {t(locale, 'modelsRefresh')}
        </button>
        <label>
          <input
            type="checkbox"
            checked={auto}
            disabled={busy || !!sample || (!ready && !auto)}
            onChange={(event) => {
              const enabled = event.target.checked
              if (storage.setRefreshModelsOnOpen(enabled)) {
                setAuto(enabled)
                setFeedback(null)
              } else setFeedback({ message: 'saveError', error: true })
            }}
          />
          {t(locale, 'modelsRefreshAuto')}
        </label>
      </div>
      <div className="model-list-summary" aria-live="polite">
        {listed === null
          ? t(locale, 'modelsBuiltIn')
          : t(locale, stale ? 'modelsStale' : 'modelsListed', { count: listed.length })}
      </div>
      <div className="model-fields">
        {fields.map(([slot, label, hint, Icon]) => {
          const id = draft[slot]
          const absent = listed !== null && !listed.includes(id)
          const tier = priceTier(id)
          const tested = label !== 'image' && passed[label] === id
          return (
            <div className="model-row" key={slot}>
              <Icon size={18} aria-hidden />
              <div>
                <label htmlFor={'model-' + slot}>
                  <strong>{t(locale, label)}</strong>
                </label>
                <small id={'hint-' + slot}>{t(locale, hint)}</small>
              </div>
              <div className="model-select">
                <select
                  id={'model-' + slot}
                  aria-label={t(locale, label)}
                  aria-describedby={'hint-' + slot + ' price-' + slot}
                  value={id}
                  disabled={busy || !!sample}
                  title={id}
                  onChange={(event) => edit({ ...draft, [slot]: event.target.value })}
                >
                  {choicesFor(slot, listed, draft, current).map((group) => (
                    <optgroup label={t(locale, group.label)} key={group.label}>
                      {group.options.map((option) => (
                        <option value={option} key={option}>
                          {modelName(option)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <small
                  id={'price-' + slot}
                  className={tier === 'modelsPaidTier' ? 'paid-tier' : ''}
                >
                  {t(locale, tier)}
                  {absent && ' · ' + t(locale, 'modelsAbsent')}
                </small>
              </div>
              {label !== 'image' && (
                <button
                  type="button"
                  disabled={busy || !ready || !!sample}
                  className="text-button model-probe"
                  aria-label={t(locale, label === 'fast' ? 'modelsTryFast' : 'modelsTryQuality')}
                  aria-description={tested ? t(locale, 'modelsProbePassed') : undefined}
                  title={tested ? t(locale, 'modelsProbePassed') : undefined}
                  onClick={(event) => {
                    origin.current = event.currentTarget
                    setSample(label)
                    setFeedback(null)
                  }}
                >
                  {tested ? <CircleCheck size={15} aria-hidden /> : <Play size={14} aria-hidden />}
                  {t(locale, 'modelsTry')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <p className="model-pricing">{t(locale, 'modelsPricing', { date: pricing })}</p>
      {sample ? (
        <div className="model-note model-confirm" id="model-sample">
          <div>
            <strong>
              {modelName(modelRoute(draft, sample).model)} · {t(locale, sample)}
            </strong>
            <p>{t(locale, 'modelsSample')}</p>
          </div>
        </div>
      ) : (
        <div className="model-note">
          <ShieldCheck size={17} aria-hidden />
          <p>{t(locale, ready ? 'modelsHint' : 'modelsMissing')}</p>
        </div>
      )}
      {!current && !feedback && !pending && <p role="alert">{t(locale, 'modelsRepair')}</p>}
      {pending ? (
        <p role="status">{t(locale, progress[pending])}</p>
      ) : (
        feedback && (
          <p role={feedback.error ? 'alert' : 'status'}>
            {feedback.name && <strong>{feedback.name} · </strong>}
            {t(locale, feedback.message)}
          </p>
        )
      )}
      <footer>
        {sample ? (
          <>
            <button
              key="back"
              type="button"
              ref={confirm}
              className="outline-button"
              onClick={back}
              aria-describedby="model-sample"
            >
              {t(locale, 'modelsBack')}
            </button>
            <button
              key="send-sample"
              type="button"
              className="outline-button key-primary"
              onClick={() => trySample(sample)}
              disabled={!ready}
              aria-describedby="model-sample"
            >
              <Play size={15} aria-hidden />
              {t(locale, 'modelsSendSample')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="text-button"
              onClick={() => edit(defaultModels)}
              disabled={busy || sameModels(draft, defaultModels)}
            >
              <RotateCcw size={14} aria-hidden />
              {t(locale, 'modelsDefault')}
            </button>
            <button
              type="button"
              ref={cancelButton}
              className="outline-button"
              onClick={busy ? cancel : onClose}
            >
              {t(locale, 'cancel')}
            </button>
            <button
              type="button"
              ref={primary}
              className="outline-button key-primary"
              disabled={!ready || busy}
              onClick={apply}
            >
              <Check size={16} aria-hidden />
              {t(locale, dirty ? 'modelsSave' : 'modelsCheck')}
            </button>
          </>
        )}
      </footer>
    </dialog>
  )
}
