import { abortable } from '../application/cancellation'
import { TranslationError } from '../domain/translation'
import limits from '../../server/src/imageContract.json'
import type { ImageTranslationRequest } from '../types'

export type ImagePayload = Omit<ImageTranslationRequest, 'image' | 'style'> & {
  jpeg: string
  style: Omit<ImageTranslationRequest['style'], 'id'>
}

export async function imagePayload(
  request: ImageTranslationRequest,
  signal: AbortSignal,
): Promise<ImagePayload> {
  signal.throwIfAborted()
  if (
    request.image.type !== 'image/jpeg' ||
    !request.image.size ||
    request.image.size > limits.preparedBytes
  )
    throw new TranslationError('invalidRequest')
  const reader = new FileReader()
  let jpeg: string
  try {
    jpeg = await abortable(
      signal,
      () =>
        new Promise<string>((resolve, reject) => {
          reader.onload = () => {
            const raw = String(reader.result)
            const prefix = 'data:image/jpeg;base64,'
            if (!raw.startsWith(prefix)) reject(new TranslationError('invalidRequest'))
            else resolve(raw.slice(prefix.length))
          }
          reader.onerror = () => reject(new TranslationError('invalidRequest'))
          reader.readAsDataURL(request.image)
        }),
    )
  } finally {
    if (reader.readyState === 1) reader.abort()
  }
  const { sourceLanguage, targetLanguage, mode, style, glossary } = request
  return {
    inputType: 'image',
    sourceLanguage,
    targetLanguage,
    mode,
    jpeg,
    style: {
      name: style.name,
      instructions: style.instructions,
      preserveFormatting: style.preserveFormatting,
    },
    glossary: glossary.map(({ source, target }) => ({ source, target })),
  }
}
