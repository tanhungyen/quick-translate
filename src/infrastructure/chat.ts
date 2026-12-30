import { invoke, isTauri } from '@tauri-apps/api/core'
import { chatErrors, type ChatConfig, type ChatProfile } from '../domain/chat'
import { TranslationError } from '../domain/translation'
import { parseTextRequest, parseResult } from '../domain/validation'
import type { TextTranslationRequest } from '../types'

import { decodeChat, clearChat } from '../application/chatDiagnostics'
import { z } from 'zod'
export const chatSupported = () => isTauri() && /Windows/i.test(navigator.userAgent)
const idSchema = z.string().regex(/^[a-f0-9]{32}$/)
const modelSchema = z.string().max(200)
const catalogSchema = z.object({
  selected: idSchema.nullable(),
  profiles: z
    .array(
      z.object({
        id: idSchema,
        revision: z.string().regex(/^[a-f0-9]{32}-[0-9]{1,20}$/),
        configured: z.boolean(),
        config: z.object({
          name: z.string().min(1).max(60),
          base: z.string().min(1).max(512),
          model: modelSchema,
          quality: modelSchema,
        }),
      }),
    )
    .max(32),
})

const target = ({ id, revision }: ChatProfile) => ({ id, revision })
async function call<T>(args: Record<string, unknown>) {
  try {
    return await invoke<T>('chat_request', args)
  } catch (error) {
    throw new TranslationError(chatErrors.find((e) => e === error) ?? 'chatStore')
  }
}
export type Edit =
  | { action: 'list' }
  | { action: 'save'; profile?: ChatProfile; config: ChatConfig }
  | { action: 'clear' | 'delete' | 'key'; profile: ChatProfile; vi?: boolean }
export async function editChat(op: Edit) {
  const args: Record<string, unknown> = { action: op.action }
  if (op.action !== 'list' && op.profile) args.target = target(op.profile)
  if (op.action === 'save') args.config = op.config
  if (op.action === 'key') args.vi = !!op.vi
  const result = catalogSchema.safeParse(await call<unknown>(args))
  if (!result.success) throw new TranslationError('chatStore')
  return result.data
}
export async function requestChat(
  p: ChatProfile,
  signal: AbortSignal,
  op:
    | { action: 'models' }
    | { action: 'sample'; quality: boolean }
    | {
        action: 'translate'
        payload: Omit<TextTranslationRequest, 'style'> & {
          style: Omit<TextTranslationRequest['style'], 'id'>
        }
      },
) {
  signal.throwIfAborted()
  const id = crypto.randomUUID().replaceAll('-', '')
  const cancel = () => void call({ action: 'cancel', id }).catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    clearChat(p.revision)
    const result = await call<unknown>({
      ...op,
      id,
      target: target(p),
    })
    signal.throwIfAborted()
    return decodeChat(result, p.revision, id, op.action)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
export async function translateChat(
  p: ChatProfile,
  input: TextTranslationRequest,
  signal: AbortSignal,
) {
  const { style, ...rest } = parseTextRequest(input)
  const { name, instructions, preserveFormatting } = style
  const { id, value, ms } = await requestChat(p, signal, {
    action: 'translate',
    payload: { ...rest, style: { name, instructions, preserveFormatting } },
  })
  return parseResult(
    {
      requestId: id,
      translation: value,
      targetLanguage: rest.targetLanguage,
      detectedSourceLanguage: rest.sourceLanguage,
      warnings: [],
      timing: { totalMs: ms },
    },
    rest.targetLanguage,
  )
}
