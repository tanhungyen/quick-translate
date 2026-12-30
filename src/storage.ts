import { z } from 'zod'
import { newId } from './utils'
import { connectionId } from './domain/connections'
import { validShortcut } from './domain/screen'
import type { AppSettings, GlossaryTerm, HistoryItem, TranslationStyle } from './types'
import { builtInStyles, defaultGlossary, defaultSettings, languages } from './data'
import {
  defaultModels,
  modelSelection,
  sameModels,
  type ModelSelection,
} from './domain/geminiModels'

// Alpha.6 cannot read new model IDs. Import its choices without ever rewriting its record.
const modelKey = 'qt.geminiModels'
const discoveredModelKey = 'qt.geminiModels.v2'
const refreshKey = 'qt.refreshGeminiModels'
function storedModels() {
  return readModels(localStorage.getItem(discoveredModelKey) ?? localStorage.getItem(modelKey))
}
function readModels(raw: string | null) {
  if (raw === null) return defaultModels
  try {
    return modelSelection.safeParse(JSON.parse(raw)).data ?? null
  } catch {
    return null
  }
}
function models() {
  try {
    return storedModels()
  } catch {
    return null
  }
}
type SaveOutcome = 'saved' | 'changed' | 'failed'
async function saveModels(
  next: ModelSelection,
  previous: ModelSelection | null,
  signal?: AbortSignal,
): Promise<SaveOutcome> {
  try {
    const checked = modelSelection.parse(next)
    const commit = (): SaveOutcome => {
      if (signal?.aborted) return 'failed'
      if (!sameModels(storedModels(), previous)) return 'changed'
      localStorage.setItem(discoveredModelKey, JSON.stringify(checked))
      return 'saved'
    }
    // Serialize the compare and write across WebViews. Never wait for a lock with a stale check.
    if (!navigator.locks) return commit()
    return await navigator.locks.request(modelKey, { ifAvailable: true }, (lock): SaveOutcome =>
      lock ? commit() : 'failed',
    )
  } catch {
    return 'failed'
  }
}

const keys = {
  settings: 'qt.settings',
  styles: 'qt.styles',
  glossary: 'qt.glossary',
  history: 'qt.history',
} as const

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const favoriteLanguagesKey = 'qt.favoriteLanguages'
const recentLanguagesKey = 'qt.recentLanguages'
const languageCodes = new Set(
  languages.filter(({ code }) => code !== 'auto').map(({ code }) => code),
)
function readLanguageCodes(key: string, limit: number) {
  const items = read<unknown>(key, [])
  if (!Array.isArray(items)) return []
  return [
    ...new Set(
      items.filter((code): code is string => typeof code === 'string' && languageCodes.has(code)),
    ),
  ].slice(0, limit)
}

function saveLanguageCodes(key: string, codes: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(codes))
    return true
  } catch {
    return false
  }
}

// The regular save path cannot write the legacy plaintext archive.
function write(
  key: Exclude<(typeof keys)[keyof typeof keys], 'qt.history'>,
  value: unknown,
): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

// Use the same allowlist in every editor. Never round-trip arbitrary properties from old settings.
// Older releases wrote an empty, nonfunctional shortcut. Migrate it once, preserving explicit opt-out thereafter.
const preferences = z.preprocess(
  (value) => {
    if (
      value &&
      typeof value === 'object' &&
      !('screenVersion' in value) &&
      'globalShortcut' in value &&
      (value.globalShortcut === '' || value.globalShortcut === 'Ctrl+Shift+T')
    )
      return { ...value, globalShortcut: defaultSettings.globalShortcut, quickPopupEnabled: true }
    return value
  },
  z.object({
    customId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional()
      .catch(undefined),
    locale: z.enum(['vi', 'en']).catch(defaultSettings.locale),
    theme: z.enum(['light', 'dark', 'system']).catch(defaultSettings.theme),
    sourceLanguage: z.string().min(1).max(20).catch(defaultSettings.sourceLanguage),
    targetLanguage: z.string().min(2).max(20).catch(defaultSettings.targetLanguage),
    defaultStyleId: z.string().min(1).max(128).catch(defaultSettings.defaultStyleId),
    translationMode: z.enum(['fast', 'quality']).catch(defaultSettings.translationMode),
    providerMode: z.enum(['mock', 'managed-proxy', 'byok']).catch(defaultSettings.providerMode),
    historyEnabled: z.literal(false).catch(false),
    privateMode: z.boolean().catch(defaultSettings.privateMode),
    screenVersion: z.literal(1).catch(1),
    globalShortcut: z
      .string()
      .max(20)
      .refine((key) => !key || validShortcut(key))
      .catch(defaultSettings.globalShortcut),
    quickPopupEnabled: z.boolean().catch(defaultSettings.quickPopupEnabled),
  }),
)

function settings(): AppSettings {
  const parsed = preferences.safeParse(read<unknown>(keys.settings, {}))
  if (!parsed.success) return { ...defaultSettings }
  const { screenVersion, ...settings } = parsed.data
  void screenVersion
  return settings
}

// A saved preferences record doubles as the setup receipt, including for older versions.
// Never manufacture one on launch. An interrupted first run must still be a first run.
function isNewProfile(): boolean {
  try {
    return Object.values(keys).every((key) => localStorage.getItem(key) === null)
  } catch {
    return true
  }
}

// A single atomic write keeps the profile reference and legacy value in sync.
// Older versions may change providerMode independently, so derive built-ins from it.
function record(value: z.output<typeof preferences>) {
  return {
    ...value,
    connectionVersion: 1,
    activeProfileId: value.customId ?? connectionId(value.providerMode),
  }
}
function normalizeExistingSettings(): boolean {
  const previous = read<unknown>(keys.settings, null)
  if (previous === null) return true
  const parsed = preferences.safeParse(previous)
  if (!parsed.success) return true
  const next = record(parsed.data)
  if (JSON.stringify(previous) === JSON.stringify(next)) return true
  return write(keys.settings, next)
}

function observePreferences(
  listener: (key: 'settings' | 'styles' | 'glossary' | 'models' | 'all') => void,
) {
  const onChange = (event: StorageEvent) => {
    if (event.storageArea !== localStorage) return
    if (event.key === null || event.key === 'qt.profileChange') listener('all')
    else if (event.key === modelKey || event.key === discoveredModelKey) listener('models')
    else if (event.key === keys.settings) listener('settings')
    else if (event.key === keys.styles) listener('styles')
    else if (event.key === keys.glossary) listener('glossary')
  }
  window.addEventListener('storage', onChange)
  return () => window.removeEventListener('storage', onChange)
}

function isHistoryItem(value: unknown): value is HistoryItem {
  if (!value || typeof value !== 'object') return false
  const row = value as Partial<HistoryItem>
  return (
    typeof row.id === 'string' &&
    typeof row.sourceContent === 'string' &&
    typeof row.translation === 'string' &&
    typeof row.createdAt === 'string' &&
    Number.isFinite(Date.parse(row.createdAt)) &&
    typeof row.sourceLanguage === 'string' &&
    typeof row.targetLanguage === 'string' &&
    typeof row.timing?.totalMs === 'number'
  )
}

function visibleHistory(rows: unknown): HistoryItem[] {
  return Array.isArray(rows) ? rows.filter(isHistoryItem) : []
}

// Treat malformed legacy lists as unavailable without changing the stored original.
function readList<T>(key: string, fallback: T[], valid: (item: T) => boolean): T[] {
  const value = read<T[]>(key, fallback)
  return Array.isArray(value) && value.every((item) => item && valid(item)) ? value : fallback
}

export const storage = {
  favoriteLanguages: () => readLanguageCodes(favoriteLanguagesKey, languageCodes.size),
  recentLanguages: () => readLanguageCodes(recentLanguagesKey, 5),
  setFavoriteLanguage(code: string, selected: boolean) {
    if (!languageCodes.has(code)) return false
    const others = readLanguageCodes(favoriteLanguagesKey, languageCodes.size).filter(
      (item) => item !== code,
    )
    return saveLanguageCodes(favoriteLanguagesKey, selected ? [code, ...others] : others)
  },
  rememberLanguage(code: string) {
    if (!languageCodes.has(code) || settings().privateMode) return
    const others = readLanguageCodes(recentLanguagesKey, 5).filter((item) => item !== code)
    saveLanguageCodes(recentLanguagesKey, [code, ...others].slice(0, 5))
  },
  refreshModelsOnOpen() {
    return read<unknown>(refreshKey, false) === true
  },
  setRefreshModelsOnOpen(enabled: boolean) {
    try {
      if (enabled) localStorage.setItem(refreshKey, 'true')
      else localStorage.removeItem(refreshKey)
      return true
    } catch {
      return false
    }
  },
  models,
  saveModels,
  settings,
  isNewProfile,
  normalizeExistingSettings,
  observePreferences,
  styles: (): TranslationStyle[] => {
    const stored = readList<TranslationStyle>(
      keys.styles,
      builtInStyles,
      (style) =>
        typeof style.id === 'string' &&
        typeof style.name === 'string' &&
        typeof style.instructions === 'string' &&
        typeof style.description === 'string',
    )
    return [
      ...stored,
      ...builtInStyles.filter(
        (b) => b.id === 'preserve-terms' && !stored.some((s) => s.id === b.id),
      ),
    ]
  },
  glossary: (): GlossaryTerm[] =>
    readList(
      keys.glossary,
      defaultGlossary,
      (term) => typeof term.source === 'string' && typeof term.target === 'string',
    ),
  history: () => visibleHistory(read<unknown>(keys.history, [])),
  saveSettings: (value: AppSettings) => {
    try {
      if (value.privateMode !== settings().privateMode)
        localStorage.setItem('qt.historyPrivacyEpoch.v1', newId())
      return write(keys.settings, record(preferences.parse({ ...value, screenVersion: 1 })))
    } catch {
      return false
    }
  },
  saveStyles: (value: TranslationStyle[]) => write(keys.styles, value),
  saveGlossary: (value: GlossaryTerm[]) => write(keys.glossary, value),
  deleteHistory(id: string): HistoryItem[] {
    // Re-read before deletion so newer and unrecognized records survive a stale view.
    const raw = localStorage.getItem(keys.history)
    if (raw === null) return []
    const rows: unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) throw new Error('Invalid legacy archive')
    const index = rows.findIndex((row) => isHistoryItem(row) && row.id === id)
    if (index !== -1) {
      rows.splice(index, 1)
      if (rows.length) localStorage.setItem(keys.history, JSON.stringify(rows))
      else localStorage.removeItem(keys.history)
    }
    return visibleHistory(rows)
  },
  clearHistory(): HistoryItem[] {
    localStorage.removeItem(keys.history)
    return []
  },
}
