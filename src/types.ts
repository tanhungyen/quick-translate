export type Locale = 'vi' | 'en'
export type Theme = 'light' | 'dark' | 'system'
export type ProviderMode = 'mock' | 'byok' | 'managed-proxy'
export type TranslationMode = 'fast' | 'quality'
export type InputType = 'text' | 'image' | 'screen' | 'file'

export interface Language {
  code: string
  name: string
  localName: string
  flag: string
}

export interface TranslationStyle {
  id: string
  name: string
  description: string
  instructions: string
  formality: 'casual' | 'neutral' | 'formal' | 'custom'
  preferredTerms: Array<{ source: string; target: string }>
  forbiddenTerms: string[]
  preserveSentenceLength: boolean
  preserveFormatting: boolean
  isBuiltIn: boolean
  isEnabled: boolean
  createdAt: string
  updatedAt: string
  rules?: {
    address?: string
    preferred?: string
    avoid?: string
    example?: string
    length?: 'normal' | 'short' | 'same'
    preserveTerms?: boolean
  }
}

export interface GlossaryTerm {
  id: string
  source: string
  target: string
  note?: string
  sourceLanguage?: string
  targetLanguage?: string
  enabled?: boolean
  preserve?: boolean
}

interface TranslationOptions {
  sourceLanguage: string
  targetLanguage: string
  mode: TranslationMode
  style: Pick<TranslationStyle, 'id' | 'name' | 'instructions' | 'preserveFormatting'>
  glossary: Pick<GlossaryTerm, 'source' | 'target'>[]
}

export interface TextTranslationRequest extends TranslationOptions {
  inputType: 'text'
  sourceContent: string
}

export interface ImageTranslationRequest extends TranslationOptions {
  inputType: 'image'
  image: Blob
}

export type TranslationRequest = TextTranslationRequest | ImageTranslationRequest

export interface TranslationResult {
  requestId: string
  detectedSourceLanguage: string
  targetLanguage: string
  translation: string
  warnings: string[]
  timing: { totalMs: number }
}

export interface ImageTranslationResult extends TranslationResult {
  sourceText: string
}

export interface HistoryItem extends TranslationResult {
  id: string
  sourceContent: string
  sourceLanguage: string
  mode: TranslationMode
  styleName: string
  inputType: InputType
  createdAt: string
  isFavorite: boolean
}

export interface AppSettings {
  customId?: string
  locale: Locale
  theme: Theme
  sourceLanguage: string
  targetLanguage: string
  defaultStyleId: string
  translationMode: TranslationMode
  providerMode: ProviderMode
  historyEnabled: boolean
  privateMode: boolean
  globalShortcut: string
  quickPopupEnabled: boolean
}

export interface DesktopPreferences {
  closeToTray: boolean
  openQuickOnLaunch: boolean
  quickAlwaysOnTop: boolean
  quickShortcut: string
}

export interface ToastMessage {
  kind: 'success' | 'info' | 'error'
  message: string
}
