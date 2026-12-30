import { z } from 'zod'
import { geminiFailures, retryDeadline, TranslationError } from '../domain/translation'
const metrics = z
  .object({
    checks: z.number().int().min(0).max(65535),
    checkMs: z.number().int().nonnegative().safe(),
    generationMs: z.number().int().nonnegative().safe(),
    generation: z.boolean(),
    headersMs: z.number().int().nonnegative().safe().nullish(),
    modelCached: z.boolean().optional(),
    status: z.number().int().min(100).max(599).nullable(),
    retryAfter: z.number().int().min(1).max(86400).nullable(),
  })
  .strict()
  .refine((m) => m.headersMs == null || (m.generation && m.headersMs <= m.generationMs))
const failure = z.enum([...geminiFailures, 'invalidRequest'])
const envelope = z.union([
  z.object({ metrics, receipt: z.object({ kind: z.string() }).passthrough() }).strict(),
  z.object({ metrics, failure }).strict(),
])
type Phase = 'test' | 'check' | 'translate' | 'translateImage' | 'validate' | 'list' | 'probe'
type Diagnostic = z.infer<typeof metrics> & {
  action: Phase
  retryAt?: number
  id: string
  error?: z.infer<typeof failure>
}
let current: Diagnostic | null = null
const listeners = new Set<() => void>()
export function snapshot() {
  return current
}
export function observe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function update(value: Diagnostic | null) {
  current = value
  for (const fn of listeners) fn()
}
export function clearDiagnostic() {
  update(null)
}
export function decodeOperation(raw: unknown, action: Phase, id: string) {
  // Accept the original strict receipt format for adapters that do not supply metrics.
  if (!raw || typeof raw !== 'object' || !('metrics' in raw)) return raw
  const parsed = envelope.safeParse(raw)
  if (!parsed.success || !/^[a-f0-9]{32}$/.test(id))
    throw new TranslationError('geminiInvalidReply')
  const data = parsed.data
  const previous =
    action === 'translate' && current?.id === id && current.action === 'check' ? current : null
  const next: Diagnostic = { ...data.metrics, action, id }
  next.retryAt = retryDeadline(next.status, next.retryAfter)
  if (previous) {
    next.checkMs += previous.checkMs
    next.checks += previous.checks
    next.modelCached = previous.modelCached
  }
  if ('failure' in data) {
    update({ ...next, error: data.failure })
    throw new TranslationError(data.failure, next.retryAt)
  }
  if (data.receipt.requestId !== id) throw new TranslationError('geminiInvalidReply')
  if (data.receipt.kind === 'rejected') next.error = failure.safeParse(data.receipt.problem).data
  update(next)
  return data.receipt
}
