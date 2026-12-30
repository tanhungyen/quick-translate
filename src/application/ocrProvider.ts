import type { ChatProfile } from '../domain/chat'
import type { ModelId } from '../domain/geminiModels'
import type { TextTranslationRequest, TranslationResult } from '../types'
import { translateChat } from '../infrastructure/chat'

// The selected profile owns its model choice. Only text crosses this boundary.
export function chatOcrProvider(profile: ChatProfile): {
  translateText: (
    input: TextTranslationRequest,
    signal: AbortSignal,
    model?: ModelId,
  ) => Promise<TranslationResult>
} {
  return { translateText: (input, signal) => translateChat(profile, input, signal) }
}
