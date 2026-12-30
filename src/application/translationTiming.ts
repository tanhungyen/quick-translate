import { latestChat } from './chatDiagnostics'
import { snapshot } from './diagnostics'
import type { ProviderMode } from '../types'

// Monotonic, per-attempt measurements. No text, service identifiers or keys in the result.
export type TranslationTiming = {
  totalMs: number
  prepareMs: number
  ocrMs?: number | 'reused'
  headersMs?: number
  remainingMs: number
  modelCached?: boolean
}

export function translationTiming(
  start: number,
  providerStart: number,
  provider: ProviderMode | 'chat',
  requestId: string,
  revision?: string,
  ocr?: number | 'reused',
): TranslationTiming {
  const totalMs = Math.max(0, Math.round(performance.now() - start))
  const localMs = Math.min(totalMs, Math.max(0, Math.round(providerStart - start)))
  const ocrMs = typeof ocr === 'number' ? Math.min(localMs, Math.max(0, Math.round(ocr))) : ocr
  let prepareMs = localMs - (typeof ocrMs === 'number' ? ocrMs : 0)
  let remainingMs = totalMs - localMs
  const gemini = provider === 'byok' ? snapshot() : null
  const chat = provider === 'chat' && revision ? latestChat(revision) : null
  const operation = gemini ?? chat
  let headersMs: number | undefined
  let modelCached: boolean | undefined
  if (
    operation &&
    !operation.error &&
    operation.action === 'translate' &&
    operation.id === requestId
  ) {
    const prepare = gemini?.checkMs ?? chat?.prepareMs ?? 0
    // Both clocks measure durations, with independent rounding at millisecond boundaries.
    if (prepare <= remainingMs + 1) {
      const extra = Math.min(prepare, remainingMs)
      prepareMs += extra
      remainingMs -= extra
      modelCached = gemini?.modelCached
      if (operation.headersMs != null && operation.headersMs <= remainingMs + 1) {
        headersMs = Math.min(operation.headersMs, remainingMs)
        remainingMs -= headersMs
      }
    }
  }
  return { totalMs, prepareMs, ocrMs, headersMs, remainingMs, modelCached }
}
