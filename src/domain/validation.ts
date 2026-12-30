import { z } from 'zod'
import type { ImageTranslationResult, TextTranslationRequest, TranslationResult } from '../types'
import { MAX_GLOSSARY_TERMS, MAX_TEXT_LENGTH, TranslationError } from './translation'

const language = z
  .string()
  .max(20)
  .regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i)
const source = z.union([language, z.literal('auto')])
const nonBlank = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim().length > 0)

// Parse into a fresh, allowlisted payload before any asynchronous readiness check.
// In particular, never serialize settings, history, style metadata or glossary notes.
const textRequest = z.object({
  inputType: z.literal('text'),
  sourceLanguage: source,
  targetLanguage: language,
  mode: z.enum(['fast', 'quality']),
  sourceContent: nonBlank(MAX_TEXT_LENGTH),
  style: z.object({
    id: nonBlank(128),
    name: nonBlank(100),
    instructions: nonBlank(1500),
    preserveFormatting: z.boolean(),
  }),
  glossary: z
    .array(z.object({ source: nonBlank(200), target: nonBlank(200) }))
    .max(MAX_GLOSSARY_TERMS),
})

export function parseTextRequest(value: unknown): TextTranslationRequest {
  const parsed = textRequest.safeParse(value)
  if (!parsed.success) throw new TranslationError('invalidRequest')
  return parsed.data
}

export const MAX_TRANSLATION_LENGTH = 100_000
export const resultSchema = z.object({
  requestId: nonBlank(128),
  detectedSourceLanguage: source,
  targetLanguage: language,
  translation: nonBlank(MAX_TRANSLATION_LENGTH),
  warnings: z.array(z.string().max(1000)).max(100),
  timing: z.object({ totalMs: z.number().finite().nonnegative() }),
})

export function parseResult(value: unknown, targetLanguage: string): TranslationResult {
  const parsed = resultSchema.safeParse(value)
  if (!parsed.success || parsed.data.targetLanguage !== targetLanguage)
    throw new TranslationError('invalidResponse')
  return parsed.data
}

const imageText = z
  .string()
  .max(MAX_TRANSLATION_LENGTH)
  .refine((text) => text === '' || (text.trim() && !text.includes('\0')))
export const imageResultSchema = resultSchema.extend({
  sourceText: imageText,
  translation: imageText,
})
export function parseImageResult(value: unknown, targetLanguage: string): ImageTranslationResult {
  const parsed = imageResultSchema.safeParse(value)
  if (
    !parsed.success ||
    parsed.data.targetLanguage !== targetLanguage ||
    Boolean(parsed.data.sourceText) !== Boolean(parsed.data.translation)
  )
    throw new TranslationError('invalidResponse')
  return parsed.data
}
