import { z } from 'zod'
import type { Locale } from '../types'

export type KeyAction = 'status' | 'save' | 'replace' | 'delete'
export type KeyOutcome = 'checked' | 'saved' | 'replaced' | 'deleted' | 'cancelled'
export type KeyStatus = { configured: false; masked: null } | { configured: true; masked: string }
export type KeyReceipt = KeyStatus & { outcome: KeyOutcome }
export type KeyProblem =
  | 'busy'
  | 'changed'
  | 'readFailed'
  | 'writeFailed'
  | 'deleteFailed'
  | 'unverified'
  | 'dialogFailed'
  | 'unavailable'

export interface CredentialPort {
  request(action: KeyAction, locale: Locale): Promise<KeyReceipt | KeyProblem>
}

const outcome = z.enum(['checked', 'saved', 'replaced', 'deleted', 'cancelled'])
const receipt = z.discriminatedUnion('configured', [
  z.object({ configured: z.literal(false), masked: z.null(), outcome }).strict(),
  z
    .object({
      configured: z.literal(true),
      masked: z
        .string()
        .length(9)
        .regex(/^•••• [A-Za-z0-9_.-]{4}$/),
      outcome,
    })
    .strict(),
])

export function parseReceipt(action: KeyAction, value: unknown): KeyReceipt | 'unavailable' {
  const parsed = receipt.safeParse(value)
  if (!parsed.success) return 'unavailable'
  const result = parsed.data
  if (action === 'status') return result.outcome === 'checked' ? result : 'unavailable'
  if (result.outcome === 'cancelled') return result
  if (action === 'save' && result.outcome === 'saved' && result.configured) return result
  if (action === 'replace' && result.outcome === 'replaced' && result.configured) return result
  if (action === 'delete' && result.outcome === 'deleted' && !result.configured) return result
  return 'unavailable'
}
