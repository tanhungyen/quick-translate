import { z } from 'zod'
import { chatErrors } from '../domain/chat'
import { retryDeadline, TranslationError } from '../domain/translation'
const timing = z.object({
  ms: z.number().int().nonnegative().safe(),
  prepareMs: z.number().int().nonnegative().safe().nullish(),
  headersMs: z.number().int().nonnegative().safe().nullish(),
  status: z.number().int().min(100).max(599).nullable().optional(),
  retryAfter: z.number().int().min(1).max(86400).nullable().optional(),
  attempted: z.boolean().optional(),
})
const receipt = z
  .union([
    timing.extend({ failure: z.enum(chatErrors) }).strict(),
    timing
      .extend({
        value: z.union([z.string().min(1).max(100000), z.array(z.string().max(200)).max(500)]),
      })
      .strict(),
  ])
  .refine(({ ms, prepareMs, headersMs, attempted }) =>
    prepareMs == null
      ? headersMs == null
      : attempted !== false && prepareMs + (headersMs ?? 0) <= ms,
  )
type Phase = 'models' | 'sample' | 'translate'
type Info = z.infer<typeof timing> & {
  id: string
  retryAt?: number
  action: Phase
  error?: (typeof chatErrors)[number]
}
const entries = new Map<string, Info>()
const listeners = new Set<() => void>()
export function observeChat(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function latestChat(revision: string) {
  return entries.get(revision)
}
export function clearChat(revision: string) {
  entries.delete(revision)
  listeners.forEach((f) => f())
}
export function decodeChat(raw: unknown, revision: string, id: string, action: Phase) {
  const parsed = receipt.safeParse(raw)
  if (!parsed.success || !/^[a-f0-9]{32}$/.test(id)) throw new TranslationError('chatResponse')
  const data = parsed.data
  const { ms, status, attempted, prepareMs, headersMs } = data
  const retryAfter = status === 429 || status === 503 ? data.retryAfter : null
  const error =
    'failure' in data
      ? data.failure
      : (action === 'models') !== Array.isArray(data.value) ||
          (status != null && (status < 200 || status >= 300))
        ? 'chatResponse'
        : undefined
  entries.delete(revision)
  if (entries.size >= 32) entries.delete(entries.keys().next().value!)
  const retryAt = retryDeadline(status, retryAfter)
  entries.set(revision, {
    ms,
    prepareMs,
    headersMs,
    status,
    attempted,
    retryAfter,
    retryAt,
    id,
    action,
    error,
  })
  listeners.forEach((f) => f())
  if (error || !('value' in data)) throw new TranslationError(error ?? 'chatResponse', retryAt)
  return { value: data.value, ms, id }
}
