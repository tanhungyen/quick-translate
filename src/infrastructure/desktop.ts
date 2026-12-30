import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { z } from 'zod'
import { validShortcut } from '../domain/screen'
import { resultSchema } from '../domain/validation'
import { MAX_TEXT_LENGTH } from '../domain/translation'
import type { DesktopPreferences, Locale } from '../types'
import { languages } from '../data'

const key = 'qt.desktop.v1'
const prefs = z.object({
  closeToTray: z.boolean().catch(false),
  openQuickOnLaunch: z.boolean().catch(false),
  quickAlwaysOnTop: z.boolean().catch(false),
  quickShortcut: z
    .string()
    .refine((v) => !v || validShortcut(v))
    .catch('Ctrl+Alt+Q'),
})
export function readDesktop(): DesktopPreferences {
  try {
    return prefs.parse(JSON.parse(localStorage.getItem(key) ?? '{}'))
  } catch {
    return prefs.parse({})
  }
}
export function saveDesktop(value: DesktopPreferences) {
  try {
    localStorage.setItem(key, JSON.stringify(prefs.parse(value)))
    return true
  } catch {
    return false
  }
}
export function observeDesktop(callback: () => void) {
  const change = (event: StorageEvent) => {
    if (event.storageArea === localStorage && (event.key === key || event.key === null)) callback()
  }
  window.addEventListener('storage', change)
  return () => window.removeEventListener('storage', change)
}
export function isQuickWindow() {
  return isTauri() && getCurrentWebviewWindow().label === 'quick'
}
export function quickRequest<T = void>(request: Record<string, unknown>): Promise<T> {
  return invoke<T>('quick_request', { request })
}
export function listenClipboard(callback: () => void) {
  return listen('quick-clipboard', callback)
}

export type DesktopStatus = {
  activeShortcut: string
  shortcutConflict: boolean
  trayAvailable: boolean
}
export const draftSchema = z
  .object({
    source: z.string().max(MAX_TEXT_LENGTH),
    targetLanguage: z.string().refine((v) => v !== 'auto' && languages.some((l) => l.code === v)),
    origin: z
      .union([z.enum(['mock', 'byok', 'managed-proxy']), z.string().regex(/^[a-f0-9]{32}$/)])
      .optional(),
    profileName: z.string().trim().min(1).max(60).optional(),
    result: resultSchema.nullable(),
  })
  .strict()
  .refine((d) => (d.origin?.length === 32) === !!d.profileName)
  .refine((d) => !d.result || (!!d.source.trim() && d.result.targetLanguage === d.targetLanguage))
export type Draft = z.infer<typeof draftSchema>
export type DesktopHandlers = {
  settings: () => void
  privacy: (enabled: boolean) => void
  draft: (value: Draft) => void
  failed: () => void
}

export const desktop = {
  sync(preferences: DesktopPreferences, locale: Locale, privateMode: boolean, enabled: boolean) {
    return invoke<DesktopStatus>('desktop_sync', {
      preferences,
      locale,
      private: privateMode,
      enabled,
    })
  },
  startup(enabled?: boolean) {
    return invoke<boolean>('desktop_startup', { enabled: enabled ?? null })
  },
  open() {
    return invoke<void>('desktop_action')
  },
  async subscribe(handlers: DesktopHandlers) {
    const off: Array<() => void> = []
    const dispose = () => off.forEach((stop) => stop())
    try {
      off.push(await listen('desktop-error', handlers.failed))
      off.push(await listen('desktop-settings', handlers.settings))
      off.push(
        await listen('desktop-private', ({ payload }) => {
          if (typeof payload === 'boolean') handlers.privacy(payload)
        }),
      )
      off.push(
        await listen('desktop-draft', ({ payload }) => {
          const draft = draftSchema.safeParse(payload)
          if (draft.success) handlers.draft(draft.data)
          else handlers.failed()
        }),
      )
      return dispose
    } catch (error) {
      dispose()
      throw error
    }
  },
}
