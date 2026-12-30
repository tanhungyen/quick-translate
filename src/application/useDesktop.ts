import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  desktop,
  observeDesktop,
  readDesktop,
  saveDesktop,
  type DesktopHandlers,
  type DesktopStatus,
} from '../infrastructure/desktop'
import { validShortcut } from '../domain/screen'
import type { CopyKey } from '../i18n'
import type { AppSettings, DesktopPreferences } from '../types'

export function useDesktop(
  supported: boolean,
  enabled: boolean,
  settings: AppSettings,
  handlers: DesktopHandlers,
) {
  const [preferences, setPreferences] = useState(readDesktop)
  const [status, setStatus] = useState<DesktopStatus>()
  const [startup, setStartup] = useState<boolean>()
  const [startupIssue, setStartupIssue] = useState(false)
  const [issue, setIssue] = useState<CopyKey>()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const latest = useRef(handlers)
  const config = useRef({ settings, enabled })
  const queue = useRef(Promise.resolve())
  useLayoutEffect(() => {
    latest.current = handlers
    config.current = { settings, enabled }
  })
  useEffect(() => {
    if (!supported) return
    let dead = false,
      dispose: (() => void) | undefined
    const stop = observeDesktop(() => setPreferences(readDesktop()))
    void desktop
      .subscribe({
        settings: () => {
          if (!dead) latest.current.settings()
        },
        privacy: (v) => {
          if (!dead) latest.current.privacy(v)
        },
        draft: (v) => {
          if (!dead) latest.current.draft(v)
        },
        failed: () => {
          if (!dead) latest.current.failed()
        },
      })
      .then((off) => {
        if (dead) off()
        else {
          dispose = off
          setReady(true)
        }
      })
      .catch(() => {
        if (!dead) latest.current.failed()
      })
    void desktop
      .startup()
      .then((value) => {
        if (!dead) setStartup(value)
      })
      .catch(() => {
        if (!dead) setStartupIssue(true)
      })
    return () => {
      dead = true
      stop()
      dispose?.()
    }
  }, [supported])

  function synchronize(patch?: Partial<DesktopPreferences>) {
    queue.current = queue.current
      .then(async () => {
        const { settings: current, enabled: active } = config.current
        const previous = readDesktop()
        const next = { ...previous, ...patch }
        if (patch?.quickShortcut && patch.quickShortcut === current.globalShortcut) {
          setIssue('screenConflict')
          return
        }
        const state = await desktop.sync(next, current.locale, current.privateMode, active)
        setStatus(state)
        if (patch) {
          if (patch.quickShortcut !== undefined && state.shortcutConflict) {
            setIssue('screenConflict')
            return
          }
          const updated = { ...readDesktop(), ...patch }
          if (!saveDesktop(updated)) {
            setStatus(await desktop.sync(previous, current.locale, current.privateMode, active))
            setIssue('saveError')
            return
          }
          setPreferences(updated)
        }
        setIssue(
          state.shortcutConflict
            ? 'screenConflict'
            : !state.trayAvailable
              ? 'quickFailed'
              : undefined,
        )
      })
      .catch(() => {
        setIssue('quickFailed')
        latest.current.failed()
      })
    return queue.current
  }
  useEffect(() => {
    if (ready) void synchronize()
  }, [ready, enabled, settings.locale, settings.privateMode, preferences])
  async function change(patch: Partial<DesktopPreferences>) {
    if (patch.quickShortcut && !validShortcut(patch.quickShortcut)) {
      setIssue('screenInvalidKey')
      return
    }
    setBusy(true)
    try {
      await synchronize(patch)
    } finally {
      setBusy(false)
    }
  }
  async function changeStartup(value: boolean) {
    setBusy(true)
    try {
      setStartup(await desktop.startup(value))
      setStartupIssue(false)
    } catch {
      setStartupIssue(true)
    } finally {
      setBusy(false)
    }
  }
  return {
    supported,
    preferences,
    status,
    issue,
    startup,
    startupIssue,
    busy,
    change,
    changeStartup,
    open: () => void desktop.open().catch(() => latest.current.failed()),
  }
}
export type DesktopControls = ReturnType<typeof useDesktop>
