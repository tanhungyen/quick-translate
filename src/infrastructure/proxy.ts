import { z } from 'zod'
import imageContract from '../../server/src/imageContract.json'
import { retryDeadline, TranslationError } from '../domain/translation'
import type { ImageTranslationRequest, TextTranslationRequest } from '../types'
import { imagePayload, type ImagePayload } from './imageWire'
import { parseImageResult } from '../domain/validation'
import { TextProvider } from './textProvider'

const healthSchema = z.object({
  service: z.literal('quick-translate-proxy'),
  ok: z.literal(true),
  configured: z.boolean(),
  requiresAuth: z.boolean().optional(),
})

export class ProxyTranslationProvider extends TextProvider {
  readonly mode = 'managed-proxy'
  override readonly supportsImages = true
  private readonly baseUrl: string

  constructor(proxyUrl: string) {
    super()
    const url = new URL(proxyUrl)
    const local =
      url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (
      (!local && url.protocol !== 'https:') ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new TranslationError('unconfigured')
    this.baseUrl = url.href.replace(/\/+$/, '')
  }

  protected async checkConnection(signal: AbortSignal) {
    const parsed = healthSchema.safeParse(await this.request(signal))
    if (!parsed.success) throw new TranslationError('invalidResponse')
    if (!parsed.data.configured) throw new TranslationError('unconfigured')
    if (parsed.data.requiresAuth) throw new TranslationError('unauthorized')
    return 'configured' as const
  }

  protected sendText(request: TextTranslationRequest, signal: AbortSignal) {
    const { name, instructions, preserveFormatting } = request.style
    return this.request(signal, { ...request, style: { name, instructions, preserveFormatting } })
  }

  override async translateImage(
    request: ImageTranslationRequest,
    signal = new AbortController().signal,
  ) {
    const payload = await imagePayload(request, signal)
    const health = await this.healthCheck(signal)
    if (!health.ok) throw new TranslationError(health.message, health.retryAt)
    return parseImageResult(await this.request(signal, payload), request.targetLanguage)
  }

  private async request(
    signal: AbortSignal,
    body?:
      | ImagePayload
      | (Omit<TextTranslationRequest, 'style'> & {
          style: Omit<TextTranslationRequest['style'], 'id'>
        }),
  ): Promise<unknown> {
    signal.throwIfAborted()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    const wait =
      body?.inputType === 'image'
        ? imageContract.generationTimeoutMs + 12_000
        : body
          ? 30_000
          : 4_000
    const timeout = setTimeout(cancel, wait)
    try {
      const path = body ? '/v1/translate/' + body.inputType : '/health'
      const response = await fetch(this.baseUrl + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      })
      controller.signal.throwIfAborted()
      if (response.status === 401 || response.status === 403)
        throw new TranslationError('unauthorized')
      if (response.status === 400 || response.status === 413)
        throw new TranslationError('invalidRequest')
      if (!response.ok) {
        const delay = response.headers.get('retry-after')
        const retryAt =
          delay && /^[0-9]+$/.test(delay)
            ? retryDeadline(response.status, Number(delay))
            : undefined
        throw new TranslationError(
          response.status === 429 ? 'proxyRateLimit' : 'unavailable',
          retryAt,
        )
      }
      const result: unknown = await response.json()
      controller.signal.throwIfAborted()
      return result
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof SyntaxError) throw new TranslationError('invalidResponse')
      throw error
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
    }
  }
}
