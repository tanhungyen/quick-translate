import { z } from 'zod'
import { defaultModels, supportsSlot, type ModelId, type ModelRoute } from '../domain/geminiModels'
import { TranslationError } from '../domain/translation'
import type { ImageTranslationRequest, TextTranslationRequest } from '../types'
import { parseImageResult } from '../domain/validation'
import { TextProvider } from './textProvider'

/** Native owns key entry, storage and Gemini traffic. Only status and translation data cross here. */
export interface NativeGeminiPort {
  healthCheck(signal: AbortSignal, route?: ModelRoute): Promise<unknown>
  translateText(request: TextTranslationRequest, signal: AbortSignal): Promise<unknown>
  translateImage?(
    request: ImageTranslationRequest,
    signal: AbortSignal,
    model: ModelId,
  ): Promise<unknown>
}

const healthSchema = z.object({ configured: z.boolean() }).strict()

export class GeminiDirectProvider extends TextProvider {
  readonly mode = 'byok'
  override readonly supportsImages: boolean

  constructor(private readonly native: NativeGeminiPort) {
    super()
    this.supportsImages = Boolean(native.translateImage)
  }

  protected async checkConnection(signal: AbortSignal, route?: ModelRoute) {
    const status = healthSchema.safeParse(await this.native.healthCheck(signal, route))
    if (!status.success) throw new TranslationError('invalidResponse')
    if (!status.data.configured) throw new TranslationError('unconfigured')
    return 'configured' as const
  }

  protected sendText(request: TextTranslationRequest, signal: AbortSignal) {
    return this.native.translateText(request, signal)
  }

  override async translateImage(
    request: ImageTranslationRequest,
    signal = new AbortController().signal,
    model = defaultModels.imageModel,
  ) {
    signal.throwIfAborted()
    if (!this.native.translateImage) throw new TranslationError('unsupported')
    if (!supportsSlot(model, 'imageModel')) throw new TranslationError('geminiModel')
    return parseImageResult(
      await this.native.translateImage(request, signal, model),
      request.targetLanguage,
    )
  }
}
