import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { screenPort } from '../infrastructure/screen'
import type { ScreenAction, ScreenResult } from '../domain/screen'
import { routeOnce, serviceId, type Destination } from '../domain/connections'
import { MAX_TEXT_LENGTH } from '../domain/translation'
import { translateRegion, type ScreenContext } from './translateRegion'
import { useOcrSession } from './ocrSession'
import type { CopyKey } from '../i18n'

export function useScreen(
  context: ScreenContext,
  enabled: boolean,
  onOpen: () => void,
  onKey: (key: string) => void,
) {
  const port = screenPort()
  const { settings, style, models, glossary } = context
  const { globalShortcut, locale, quickPopupEnabled } = settings
  const reader = useOcrSession(settings.sourceLanguage, settings.privateMode)
  const [active, setActive] = useState('')
  const [saving, setSaving] = useState(false)
  const [keyIssue, setKeyIssue] = useState<CopyKey>()
  const [issue, setIssue] = useState<CopyKey>()
  const [result, setResult] = useState<ScreenResult>()
  const [attemptId, setAttemptId] = useState<string>()
  const [selecting, setSelecting] = useState(false)
  const task = useRef<AbortController | null>(null)
  const original = useRef<Blob | null>(null)
  const popup = useRef(false)
  const latest = useRef<ScreenResult | undefined>(undefined)
  const generation = useRef(0)
  const handlers = useRef<{ start: () => void; action: (name: ScreenAction) => void } | null>(null)
  const savingKey = useRef(false)
  const selectingNow = useRef(false)
  const initialized = useRef(false)
  const saveKey = useRef(onKey)
  useLayoutEffect(() => {
    saveKey.current = onKey
  }, [onKey])

  async function register(key: string, save = true) {
    if (!port || savingKey.current) return
    savingKey.current = true
    setSaving(true)
    setKeyIssue(undefined)
    try {
      const registered = await port.register(key)
      setActive(registered)
      if (save) saveKey.current(registered)
    } catch (error) {
      setKeyIssue(
        error === 'screenConflict' || error === 'screenInvalidKey' ? error : 'screenFailed',
      )
    } finally {
      savingKey.current = false
      setSaving(false)
    }
  }
  function reveal() {
    popup.current = false
    onOpen()
    void port?.show('main').catch(() => setIssue('screenFailed'))
  }
  function publish(value: ScreenResult) {
    if (!popup.current) return
    void port?.publish(value).catch(() => {
      if (popup.current && latest.current === value) {
        setIssue('screenPopupFailed')
        reveal()
      }
    })
  }
  function report(value: ScreenResult) {
    latest.current = value
    setResult(value)
    publish(value)
  }
  function stop(clear = false) {
    task.current?.abort()
    task.current = null
    if (clear) {
      original.current = null
      latest.current = undefined
      setResult(undefined)
    } else if (latest.current?.progress)
      report({ ...latest.current, progress: undefined, problem: 'screenCanceled' })
  }
  async function run(blob: Blob, previous?: ScreenResult, once?: Destination) {
    const next = once ? { ...context, ...routeOnce(settings, once) } : context
    stop(true)
    setAttemptId(serviceId(next.settings))
    original.current = blob
    const controller = new AbortController()
    task.current = controller
    try {
      await translateRegion(blob, next, controller.signal, report, previous, reader)
    } catch {
      if (!controller.signal.aborted && latest.current)
        report({ ...latest.current, progress: undefined, problem: 'imageReadError' })
    } finally {
      if (task.current === controller) task.current = null
    }
  }
  function retry(once?: Destination) {
    if (!original.current || task.current || selectingNow.current || !latest.current?.problem)
      return
    if (once && (popup.current || latest.current !== result)) return
    void run(original.current, latest.current, once)
  }
  async function start(hide = true) {
    if (!enabled || !port || selectingNow.current) return
    const token = ++generation.current
    selectingNow.current = true
    setSelecting(true)
    setIssue(undefined)
    try {
      const blob = await port.select(locale, hide)
      if (!blob || token !== generation.current) return
      stop(true)
      popup.current = quickPopupEnabled
      if (popup.current) {
        try {
          await port.show('popup')
        } catch {
          setIssue('screenPopupFailed')
          reveal()
        }
      } else reveal()
      if (token === generation.current) void run(blob)
    } catch (error) {
      setIssue(
        error === 'imageDimensionsError' ||
          error === 'imageSizeError' ||
          error === 'screenFocusFailed'
          ? error
          : 'screenFailed',
      )
      reveal()
    } finally {
      selectingNow.current = false
      setSelecting(false)
    }
  }
  useLayoutEffect(() => {
    if (popup.current) action('close')
    else stop(true)
    // Discard the previous crop so retry cannot send it to a different destination.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.customId, settings.providerMode, context.profile?.revision])
  function action(name: ScreenAction) {
    if (!popup.current) return
    if (name === 'ready' && latest.current) publish(latest.current)
    if (name === 'open') reveal()
    if (name === 'close' || name === 'closed') {
      reader.close()
      popup.current = false
      generation.current++
      stop(true)
      if (name === 'close') void port?.show('dismiss').catch(() => setIssue('screenFailed'))
    }
    if (name === 'cancel') stop()
    if (name === 'retry') retry()
  }
  useLayoutEffect(() => {
    handlers.current = { start: () => void start(false), action }
  })
  useEffect(() => {
    if (!port || !enabled) return
    let dead = false,
      dispose: (() => void) | undefined
    void port
      .subscribe(
        () => {
          if (!dead) handlers.current?.start()
        },
        (name) => {
          if (!dead) handlers.current?.action(name)
        },
      )
      .then((off) => {
        if (dead) off()
        else dispose = off
      })
      .catch(() => {
        if (!dead) setIssue('screenFailed')
      })
    return () => {
      dead = true
      dispose?.()
    }
  }, [port, enabled])
  useEffect(() => {
    if (!port || !enabled) return
    if (initialized.current && globalShortcut === active) return
    initialized.current = true
    void register(globalShortcut, false)
    // Failed registrations must wait for an explicit retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port, enabled, globalShortcut])
  useEffect(
    () => () => {
      generation.current++
      task.current?.abort()
      task.current = null
    },
    [],
  )
  useLayoutEffect(() => {
    generation.current++
    if (task.current) stop()
    // Invalidate a pending selection before any changed provider or language can receive its text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    context.profile?.revision,
    settings.customId,
    settings.providerMode,
    settings.sourceLanguage,
    settings.privateMode,
    settings.targetLanguage,
    settings.translationMode,
    style,
    models,
    glossary,
    locale,
    quickPopupEnabled,
    enabled,
  ])
  return {
    supported: !!port,
    active,
    saving,
    register,
    keyIssue,
    issue,
    selecting,
    start,
    result,
    cancel: () => stop(),
    clear: () => {
      reader.close()
      if (popup.current) action('close')
      else stop(true)
    },
    retry: () => retry(),
    failedId: result?.problem ? attemptId : undefined,
    retryWith:
      !selecting &&
      result?.problem &&
      result.preview &&
      result.original?.trim() &&
      result.original.length <= MAX_TEXT_LENGTH &&
      result.source === settings.sourceLanguage
        ? (destination: Destination) => retry(destination)
        : undefined,
  }
}
export type ScreenControls = ReturnType<typeof useScreen>
