import { decodeOperation } from '../application/diagnostics'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'
import { abortable } from '../application/cancellation'
import { geminiFailures, TranslationError, type GeminiFailure } from '../domain/translation'
import { resultSchema, imageResultSchema } from '../domain/validation'
import { imagePayload, type ImagePayload } from './imageWire'
import {
  modelId,
  modelSelection,
  modelRoute,
  defaultModels,
  sameModels,
  type ModelId,
  type ModelRoute,
  type ModelSelection,
} from '../domain/geminiModels'
import type { TextTranslationRequest } from '../types'
import type { NativeGeminiPort } from './geminiDirect'

const failure = z.enum([...geminiFailures, 'invalidRequest'])
const checked = z
  .object({
    kind: z.literal('checked'),
    requestId: z.string(),
    model: modelId,
  })
  .strict()
const translated = resultSchema
  .extend({
    kind: z.literal('translated'),
    detectedSourceLanguage: z.string().regex(/^(?:auto|[a-z]{2,3})$/),
    translation: resultSchema.shape.translation.refine((text) => !text.includes('\0')),
    warnings: z
      .array(
        z
          .string()
          .max(1000)
          .refine((text) => Boolean(text.trim()) && !text.includes('\0')),
      )
      .max(10),
    timing: resultSchema.shape.timing.strict(),
  })
  .strict()
const imageTranslated = translated.extend({
  kind: z.literal('imageTranslated'),
  sourceText: imageResultSchema.shape.sourceText,
  translation: imageResultSchema.shape.translation,
})

type Operation =
  | { action: 'translateImage'; id: string; model: ModelId; payload: ImagePayload }
  | { action: 'list'; id: string }
  | { action: 'test' | 'check' | 'probe'; id: string; route: ModelRoute }
  | { action: 'validate'; id: string; models: ModelSelection }
  | {
      action: 'translate'
      id: string
      model: ModelId
      payload: Omit<TextTranslationRequest, 'style'> & {
        style: Omit<TextTranslationRequest['style'], 'id'>
      }
    }

function requestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

async function call(op: Operation, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted()
  const cancel = () => {
    void invoke('gemini_request', { action: 'cancel', id: op.id }).catch(() => undefined)
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const raw = await abortable(signal, () => invoke<unknown>('gemini_request', op))
    signal.throwIfAborted()
    return decodeOperation(raw, op.action, op.id)
  } catch (error) {
    signal.throwIfAborted()
    const parsed = failure.safeParse(error instanceof TranslationError ? error.code : error)
    if (
      !parsed.success ||
      (parsed.data === 'invalidRequest' &&
        op.action !== 'translate' &&
        op.action !== 'translateImage')
    ) {
      throw new TranslationError('geminiInvalidReply')
    }
    throw new TranslationError(
      parsed.data,
      error instanceof TranslationError ? error.retryAt : undefined,
    )
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function check(action: 'test' | 'check', id: string, signal: AbortSignal, route: ModelRoute) {
  const receipt = checked.safeParse(await call({ action, id, route }, signal))
  if (!receipt.success || receipt.data.requestId !== id || receipt.data.model !== route.model)
    throw new TranslationError('geminiInvalidReply')
}

const listed = z
  .object({
    kind: z.literal('listed'),
    requestId: z.string(),
    models: z.array(modelId).max(256),
  })
  .strict()
const probeRoute = z.object({ model: modelId, mode: z.enum(['fast', 'quality']) }).strict()
const probed = probeRoute.extend({ kind: z.literal('probed'), requestId: z.string() }).strict()
type NativeResult<T> = { ok: true; value: T } | { ok: false; problem: GeminiFailure }

async function settingsRequest<T>(
  signal: AbortSignal,
  operation: Operation,
  parse: (raw: unknown) => T | undefined,
): Promise<NativeResult<T>> {
  signal.throwIfAborted()
  if (!isTauri()) return { ok: false, problem: 'geminiVault' }
  try {
    const raw = await call(operation, signal)
    signal.throwIfAborted()
    const value = parse(raw)
    if (value !== undefined) return { ok: true, value }
  } catch (error) {
    signal.throwIfAborted()
    const code = z
      .enum(geminiFailures)
      .safeParse(error instanceof TranslationError ? error.code : undefined)
    if (code.success) return { ok: false, problem: code.data }
  }
  return { ok: false, problem: 'geminiInvalidReply' }
}

export function listModels(signal: AbortSignal): Promise<NativeResult<ModelId[]>> {
  const id = requestId()
  return settingsRequest(signal, { action: 'list', id }, (raw) => {
    const data = listed.safeParse(raw).data
    if (data && data.requestId === id && new Set(data.models).size === data.models.length)
      return data.models
  })
}

export async function probeModel(
  route: ModelRoute,
  signal: AbortSignal,
): Promise<NativeResult<ModelRoute>> {
  signal.throwIfAborted()
  const input = probeRoute.safeParse(route)
  if (!input.success) return { ok: false, problem: 'geminiModel' }
  const id = requestId()
  return settingsRequest(signal, { action: 'probe', id, route: input.data }, (raw) => {
    const data = probed.safeParse(raw).data
    if (
      data &&
      data.requestId === id &&
      data.model === input.data.model &&
      data.mode === input.data.mode
    )
      return input.data
  })
}

const verified = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('verified'), requestId: z.string(), models: modelSelection }).strict(),
  z
    .object({
      kind: z.literal('rejected'),
      requestId: z.string(),
      model: modelId,
      problem: z.enum(geminiFailures),
    })
    .strict(),
])
export type Verification =
  { ok: true; models: ModelSelection } | { ok: false; problem: GeminiFailure; model?: ModelId }
export async function verifyModels(
  proposal: ModelSelection,
  signal: AbortSignal,
): Promise<Verification> {
  signal.throwIfAborted()
  const input = modelSelection.safeParse(proposal)
  if (!input.success) return { ok: false, problem: 'geminiModel' }
  if (!isTauri()) return { ok: false, problem: 'geminiVault' }
  const id = requestId()
  const invalid = { ok: false, problem: 'geminiInvalidReply' } as const
  try {
    const receipt = verified.safeParse(
      await call({ action: 'validate', id, models: input.data }, signal),
    )
    signal.throwIfAborted()
    if (!receipt.success || receipt.data.requestId !== id) return invalid
    if (receipt.data.kind === 'rejected') {
      const { model, problem } = receipt.data
      return Object.values(input.data).includes(model) ? { ok: false, model, problem } : invalid
    }
    return sameModels(receipt.data.models, input.data) ? { ok: true, models: input.data } : invalid
  } catch (error) {
    signal.throwIfAborted()
    const parsed = z
      .enum(geminiFailures)
      .safeParse(error instanceof TranslationError ? error.code : undefined)
    return parsed.success ? { ok: false, problem: parsed.data } : invalid
  }
}

// A settings check never authorizes a later POST. Translation always repeats its own preflight.
export async function testGeminiConnection(
  signal: AbortSignal,
  route = modelRoute(defaultModels, 'fast'),
): Promise<'geminiConnected' | GeminiFailure | 'invalidRequest'> {
  signal.throwIfAborted()
  if (!isTauri()) return 'geminiVault'
  try {
    await check('test', requestId(), signal, route)
    signal.throwIfAborted()
    return 'geminiConnected'
  } catch (error) {
    signal.throwIfAborted()
    const parsed = failure.safeParse(error instanceof TranslationError ? error.code : undefined)
    return parsed.success ? parsed.data : 'geminiInvalidReply'
  }
}

export function nativeGeminiPort(): NativeGeminiPort | undefined {
  if (!isTauri()) return undefined
  const checks = new WeakMap<AbortSignal, { id: string; route: ModelRoute }>()
  return {
    async translateImage(input, signal, model) {
      const id = requestId()
      const payload = await imagePayload(input, signal)
      const result = imageTranslated.safeParse(
        await call({ action: 'translateImage', id, model, payload }, signal),
      )
      if (
        !result.success ||
        result.data.requestId !== id ||
        result.data.targetLanguage !== input.targetLanguage
      )
        throw new TranslationError('geminiInvalidReply')
      return result.data
    },
    async healthCheck(signal, selection = modelRoute(defaultModels, 'fast')) {
      const route = { mode: selection.mode, model: selection.model }
      const id = requestId()
      checks.delete(signal)
      await check('check', id, signal, route)
      signal.throwIfAborted()
      checks.set(signal, { id, route })
      return { configured: true }
    },
    async translateText(input, signal) {
      signal.throwIfAborted()
      const permit = checks.get(signal)
      checks.delete(signal)
      if (!permit || permit.route.mode !== input.mode) throw new TranslationError('geminiChanged')
      const { id, route } = permit
      const { name, instructions, preserveFormatting } = input.style
      const payload = { ...input, style: { name, instructions, preserveFormatting } }
      const result = translated.safeParse(
        await call({ action: 'translate', id, model: route.model, payload }, signal),
      )
      if (
        !result.success ||
        result.data.requestId !== id ||
        result.data.targetLanguage !== input.targetLanguage
      )
        throw new TranslationError('geminiInvalidReply')
      return result.data
    },
  }
}
