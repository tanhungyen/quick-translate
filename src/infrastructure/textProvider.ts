import {
  defaultModels,
  modelRoute,
  modelId,
  type ModelId,
  type ModelRoute,
} from '../domain/geminiModels'
import type {
  ImageTranslationRequest,
  ImageTranslationResult,
  ProviderMode,
  TextTranslationRequest,
  TranslationResult,
} from '../types'
import {
  safeError,
  TranslationError,
  type ProviderHealth,
  type TranslationProvider,
} from '../domain/translation'
import { parseResult, parseTextRequest } from '../domain/validation'

/** Shared boundary for the text-only providers available in milestone 02.02. */
export abstract class TextProvider implements TranslationProvider {
  abstract readonly mode: ProviderMode
  readonly supportsImages: boolean = false
  protected abstract checkConnection(
    signal: AbortSignal,
    route?: ModelRoute,
  ): Promise<'configured' | 'mock'>
  protected abstract sendText(
    request: TextTranslationRequest,
    signal: AbortSignal,
  ): Promise<unknown>

  async healthCheck(
    signal = new AbortController().signal,
    route?: ModelRoute,
  ): Promise<ProviderHealth> {
    signal.throwIfAborted()
    try {
      const message = await this.checkConnection(signal, route)
      signal.throwIfAborted()
      return { ok: true, message }
    } catch (error) {
      signal.throwIfAborted()
      const { code, retryAt } = safeError(error)
      return { ok: false, message: code, retryAt }
    }
  }

  async translateText(
    request: TextTranslationRequest,
    signal = new AbortController().signal,
    model?: ModelId,
  ): Promise<TranslationResult> {
    signal.throwIfAborted()
    const payload = parseTextRequest(request)
    if (this.mode === 'byok' && model !== undefined && !modelId.safeParse(model).success)
      throw new TranslationError('geminiModel')
    const route =
      this.mode === 'byok'
        ? { mode: payload.mode, model: model ?? modelRoute(defaultModels, payload.mode).model }
        : undefined
    const health = await this.healthCheck(signal, route)
    signal.throwIfAborted()
    if (!health.ok) throw new TranslationError(health.message, health.retryAt)
    try {
      const value = await this.sendText(payload, signal)
      signal.throwIfAborted()
      return parseResult(value, payload.targetLanguage)
    } catch (error) {
      signal.throwIfAborted()
      throw safeError(error)
    }
  }

  async translateImage(
    _request: ImageTranslationRequest,
    signal?: AbortSignal,
  ): Promise<ImageTranslationResult> {
    signal?.throwIfAborted()
    throw new TranslationError('unsupported')
  }
}
