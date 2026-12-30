import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { z } from 'zod'
import {
  historyStatusSchema,
  historyPageSchema,
  historyQuerySchema,
  historyItemSchema,
  type HistoryQuery,
} from '../domain/history'
import type { HistoryItem, Locale } from '../types'
import { storage } from '../storage'
import { newId } from '../utils'
const consent = 'qt.historyConsent.v1'
export const historySupported = () => isTauri() && /Windows/i.test(navigator.userAgent)
export function historyConsent() {
  try {
    return localStorage.getItem(consent) === 'true'
  } catch {
    return false
  }
}
function saveConsent(enabled: boolean) {
  try {
    if (historyConsent() !== enabled) localStorage.setItem('qt.historyPrivacyEpoch.v1', newId())
    localStorage.setItem(consent, String(enabled))
    window.dispatchEvent(new Event('qt-history-policy'))
  } catch {
    throw 'saveError'
  }
}
const errors = new Set([
  'historyInvalid',
  'historyStore',
  'historyVault',
  'historyLocked',
  'historyPrivate',
  'historyPassword',
  'historyBusy',
  'historyUnavailable',
])
export async function historyRequest<T = unknown>(request: Record<string, unknown>): Promise<T> {
  if (!historySupported()) throw 'historyUnavailable'
  try {
    return await invoke<T>('history_request', request)
  } catch (error) {
    throw typeof error === 'string' && errors.has(error) ? error : 'historyStore'
  }
}
export async function setHistoryPrivacy(privateMode: boolean) {
  if (historySupported()) await historyRequest({ action: 'policy', private: privateMode })
}
export const historyPort = {
  async status(privateMode = storage.settings().privateMode) {
    await setHistoryPrivacy(privateMode)
    const value = historyStatusSchema.parse(await historyRequest({ action: 'status' }))
    saveConsent(value.enabled)
    return value
  },
  async configure(
    enabled: boolean,
    retentionDays: number | null,
    privateMode = storage.settings().privateMode,
  ) {
    await setHistoryPrivacy(privateMode)
    const value = historyStatusSchema.parse(
      await historyRequest({ action: 'configure', enabled, retentionDays }),
    )
    saveConsent(value.enabled)
    return value
  },
  async query(query: HistoryQuery) {
    return historyPageSchema.parse(
      await historyRequest({ action: 'query', query: historyQuerySchema.parse(query) }),
    )
  },
  favorite: (id: string, favorite: boolean) => historyRequest({ action: 'favorite', id, favorite }),
  remove: (scope: { id?: string; from?: string; to?: string; all?: true }) =>
    historyRequest({ action: 'remove', ...scope }),
  async export(query: HistoryQuery, locale: Locale) {
    return z
      .object({ exported: z.number().int().nonnegative(), cancelled: z.boolean() })
      .parse(await historyRequest({ action: 'export', query, locale }))
  },
  async migrate(raw: string) {
    return z
      .object({
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        verified: z.literal(true),
        count: z.number().int().nonnegative(),
      })
      .parse(await historyRequest({ action: 'migrate', raw }))
  },
  lock: () => historyRequest({ action: 'lock' }),
  unlock: (locale: Locale) => historyRequest({ action: 'unlock', locale }),
  password: (locale: Locale, remove: boolean) =>
    historyRequest({ action: 'password', locale, remove }),
}
export async function beginHistory() {
  const reply = z
    .object({ token: z.string().length(32).nullable() })
    .parse(await historyRequest({ action: 'begin' }))
  return reply.token
}
export async function appendHistory(token: string, item: HistoryItem) {
  return z
    .object({ saved: z.boolean() })
    .parse(await historyRequest({ action: 'append', token, item: historyItemSchema.parse(item) }))
    .saved
}
export function subscribeHistory(callback: () => void) {
  return listen('history-changed', callback)
}
export function legacyRaw() {
  try {
    return localStorage.getItem('qt.history')
  } catch {
    throw 'historyStore'
  }
}
export function deleteLegacy(expected: string) {
  if (legacyRaw() !== expected) throw 'historyLegacyChanged'
  localStorage.removeItem('qt.history')
}
export async function fingerprint(raw: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))),
  )
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}
