import type { ModelId, ModelRoute } from './geminiModels'
import type {
  ImageTranslationRequest,
  ImageTranslationResult,
  ProviderMode,
  TextTranslationRequest,
  TranslationResult,
} from '../types'

export const MAX_TEXT_LENGTH = 10_000
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_GLOSSARY_TERMS = 100

export const geminiFailures = [
  'geminiNoKey',
  'geminiVault',
  'geminiBusy',
  'geminiChanged',
  'geminiKeyRejected',
  'geminiAccessDenied',
  'geminiQuota',
  'geminiRateLimit',
  'geminiNetwork',
  'geminiCheckTimeout',
  'geminiServerTimeout',
  'geminiTimeout',
  'geminiService',
  'geminiModel',
  'geminiInvalidReply',
  'geminiBlocked',
  'geminiTooLong',
  'geminiCancelled',
] as const
export type GeminiFailure = (typeof geminiFailures)[number]

export type TranslationFailure =
  | GeminiFailure
  | (typeof import('./chat').chatErrors)[number]
  | 'unconfigured'
  | 'unavailable'
  | 'proxyRateLimit'
  | 'unauthorized'
  | 'invalidResponse'
  | 'invalidRequest'
  | 'unsupported'

export class TranslationError extends Error {
  constructor(
    readonly code: TranslationFailure,
    readonly retryAt?: number,
  ) {
    super(code)
    this.name = 'TranslationError'
  }
}

export type ProviderHealth =
  | { ok: true; message: 'mock' | 'configured' }
  | { ok: false; message: TranslationFailure; retryAt?: number }

// Anchor the delay to this response, so reopening a panel never restarts the wait.
export function retryDeadline(status?: number | null, seconds?: number | null) {
  if (
    (status === 429 || status === 503) &&
    seconds &&
    Number.isInteger(seconds) &&
    seconds > 0 &&
    seconds <= 86400
  )
    return Date.now() + seconds * 1000
}

export interface TranslationProvider {
  readonly mode: ProviderMode
  readonly supportsImages: boolean
  healthCheck(signal?: AbortSignal, route?: ModelRoute): Promise<ProviderHealth>
  translateText(
    request: TextTranslationRequest,
    signal?: AbortSignal,
    model?: ModelId,
  ): Promise<TranslationResult>
  translateImage(
    request: ImageTranslationRequest,
    signal?: AbortSignal,
    model?: ModelId,
  ): Promise<ImageTranslationResult>
}

export type ProviderResolver = (mode: ProviderMode) => TranslationProvider | null

// Never propagate a transport's raw error, request, credentials or response to the UI.
export function safeError(error: unknown): TranslationError {
  return error instanceof TranslationError
    ? new TranslationError(error.code, error.retryAt)
    : new TranslationError('unavailable')
}
