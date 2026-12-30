import { TranslationError } from '../domain/translation'
import { MAX_TRANSLATION_LENGTH } from '../domain/validation'
import type { TextTranslationRequest, TranslationResult } from '../types'
import { newId } from '../utils'
import { TextProvider } from './textProvider'

const examples = new Map([
  ['welcome to quick translate', 'chào mừng bạn đến với quick translate'],
  [
    'translate clearly, preserve meaning, and keep your workflow moving.',
    'dịch rõ ràng, giữ nguyên ý nghĩa và tiếp tục công việc của bạn.',
  ],
  [
    'the future belongs to those who prepare for it today.',
    'tương lai thuộc về những người chuẩn bị cho nó từ hôm nay.',
  ],
  ['hello', 'xin chào'],
  ['thank you', 'cảm ơn bạn'],
])

export class MockTranslationProvider extends TextProvider {
  readonly mode = 'mock'

  protected async checkConnection() {
    return 'mock' as const
  }

  protected async sendText(request: TextTranslationRequest): Promise<TranslationResult> {
    const started = performance.now()
    const source = request.sourceContent.trim()
    const sample =
      request.targetLanguage === 'vi' && ['auto', 'en'].includes(request.sourceLanguage)
        ? examples.get(source.toLowerCase())
        : undefined
    let translation = sample ?? '[' + request.targetLanguage.toUpperCase() + '] ' + source
    for (const term of request.glossary) {
      if (!term.source.trim()) continue
      const escaped = term.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      translation = translation.replace(new RegExp(escaped, 'gi'), () => term.target)
      if (translation.length > MAX_TRANSLATION_LENGTH) throw new TranslationError('invalidRequest')
    }
    if (request.style.id === 'concise' && translation.length > 100)
      translation = translation.slice(0, 97) + '…'
    if (request.style.id === 'friendly' && sample) translation = translation.replace(/\.$/, ' nhé.')
    return {
      requestId: newId('translation'),
      detectedSourceLanguage: request.sourceLanguage,
      targetLanguage: request.targetLanguage,
      translation,
      warnings: [],
      timing: { totalMs: Math.round(performance.now() - started) },
    }
  }
}
