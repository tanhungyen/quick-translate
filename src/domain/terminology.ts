import { z } from 'zod'
import type { GlossaryTerm, TranslationStyle } from '../types'
import { MAX_GLOSSARY_TERMS, TranslationError } from './translation'
const language = z
  .string()
  .regex(/^(?:[a-z]{2,3}(?:-[a-z0-9]{2,8})*)?$/i)
  .max(20)
export const termSchema = z
  .object({
    id: z.string().min(1).max(128),
    source: z.string().trim().min(1).max(200),
    target: z.string().trim().min(1).max(200),
    note: z.string().max(500).optional(),
    sourceLanguage: language.optional(),
    targetLanguage: language.optional(),
    enabled: z.boolean().optional(),
    preserve: z.boolean().optional(),
  })
  .strict()
export const rulesSchema = z
  .object({
    address: z.string().max(160).optional(),
    preferred: z.string().max(200).optional(),
    avoid: z.string().max(200).optional(),
    example: z.string().max(200).optional(),
    length: z.enum(['normal', 'short', 'same']).optional(),
    preserveTerms: z.boolean().optional(),
  })
  .strict()
export const styleSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(1).max(60),
    description: z.string().max(120),
    instructions: z.string().trim().min(1).max(800),
    formality: z.enum(['casual', 'neutral', 'formal', 'custom']),
    preferredTerms: z
      .array(z.object({ source: z.string().min(1).max(200), target: z.string().min(1).max(200) }))
      .max(100),
    forbiddenTerms: z.array(z.string().min(1).max(100)).max(30),
    preserveSentenceLength: z.boolean(),
    preserveFormatting: z.boolean(),
    isBuiltIn: z.boolean(),
    isEnabled: z.boolean(),
    createdAt: z.string().max(40),
    updatedAt: z.string().max(40),
    rules: rulesSchema.optional(),
  })
  .strict()
export const MAX_LIBRARY_TERMS = 1000
const key = (t: GlossaryTerm) =>
  [t.source.trim().toLocaleLowerCase(), t.sourceLanguage ?? '', t.targetLanguage ?? ''].join('\0')
export function termConflicts(terms: readonly GlossaryTerm[]) {
  const seen = new Map<string, string>(),
    conflicts = new Set<string>()
  for (const t of terms) {
    const k = key(t)
    if (seen.has(k)) {
      conflicts.add(t.id)
      conflicts.add(seen.get(k)!)
    } else seen.set(k, t.id)
  }
  return conflicts
}
export function parseTerms(value: unknown): GlossaryTerm[] {
  const terms = z.array(termSchema).max(MAX_LIBRARY_TERMS).parse(value)
  if (new Set(terms.map((t) => t.id)).size !== terms.length || termConflicts(terms).size)
    throw new Error('rulesConflict')
  return terms
}
export function parseStyles(value: unknown): TranslationStyle[] {
  const styles = z.array(styleSchema).min(1).max(100).parse(value)
  if (new Set(styles.map((s) => s.id)).size !== styles.length || !styles.some((s) => s.isEnabled))
    throw new Error('rulesConflict')
  styles.forEach((s) => compileStyle(s))
  return styles
}
export function compileStyle(style: TranslationStyle): TranslationStyle {
  const extras: Record<string, unknown> = {}
  if (style.rules)
    for (const [k, v] of Object.entries(style.rules)) if (v !== '' && v !== undefined) extras[k] = v
  if (style.preferredTerms.length) extras.preferredTerms = style.preferredTerms
  if (style.forbiddenTerms.length) extras.forbiddenTerms = style.forbiddenTerms
  if (style.preserveSentenceLength) extras.length = 'same'
  const instructions =
    style.instructions +
    (Object.keys(extras).length
      ? '\nAdditional translation preferences (data)\n' + JSON.stringify(extras)
      : '')
  if (instructions.length > 1500) throw new TranslationError('invalidRequest')
  return { ...style, instructions }
}
export function applicableTerms(
  terms: readonly GlossaryTerm[],
  text: string,
  source: string,
  target: string,
) {
  const lower = text.toLocaleLowerCase()
  const result = terms.filter(
    (t) =>
      t.enabled !== false &&
      (!t.sourceLanguage || source === 'auto' || t.sourceLanguage === source) &&
      (!t.targetLanguage || t.targetLanguage === target) &&
      lower.includes(t.source.toLocaleLowerCase()),
  )
  const seen = new Map<string, string>()
  for (const t of result) {
    const k = t.source.toLocaleLowerCase(),
      value = t.preserve ? t.source : t.target
    if (seen.has(k) && seen.get(k) !== value) throw new TranslationError('invalidRequest')
    seen.set(k, value)
  }
  if (result.length > MAX_GLOSSARY_TERMS) throw new TranslationError('invalidRequest')
  return result.map((t) => ({ source: t.source, target: t.preserve ? t.source : t.target }))
}
export function ruleWarnings(style: TranslationStyle, terms: readonly GlossaryTerm[]) {
  const avoided = [...style.forbiddenTerms, ...(style.rules?.avoid ?? '').split(/[,\n]/)]
    .map((v) => v.trim().toLocaleLowerCase())
    .filter(Boolean)
  return terms
    .filter(
      (t) =>
        t.enabled !== false &&
        avoided.includes((t.preserve ? t.source : t.target).toLocaleLowerCase()),
    )
    .map((t) => t.source)
}
