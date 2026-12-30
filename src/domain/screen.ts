import type { CopyKey } from '../i18n'
import type { Locale, ProviderMode, Theme } from '../types'
import type { TranslationTiming } from '../application/translationTiming'

export const defaultShortcut = 'Ctrl+Shift+Q'
export const shortcutPrefixes = ['Ctrl+Shift', 'Ctrl+Alt', 'Alt+Shift', 'Ctrl+Alt+Shift'] as const
export function validShortcut(key: string) {
  return /^(Ctrl\+Shift|Ctrl\+Alt|Alt\+Shift|Ctrl\+Alt\+Shift)\+[A-Z0-9]$/.test(key)
}
export type ScreenAction = 'ready' | 'open' | 'close' | 'closed' | 'cancel' | 'retry'
export type ScreenResult = {
  locale: Locale
  theme: Theme
  provider: ProviderMode | 'chat'
  profileName?: string
  target: string
  source: string
  preview?: string
  original?: string
  translation?: string
  elapsed?: TranslationTiming
  warnings?: string[]
  progress?: 'imagePreparing' | 'imageOcrReading' | 'translating'
  problem?: CopyKey
  retryAt?: number
}
export type ScreenPort = {
  register: (key: string) => Promise<string>
  select: (locale: Locale, hide: boolean) => Promise<Blob | null>
  show: (destination: 'main' | 'popup' | 'dismiss') => Promise<void>
  subscribe: (start: () => void, action: (name: ScreenAction) => void) => Promise<() => void>
  publish: (result: ScreenResult) => Promise<void>
}
