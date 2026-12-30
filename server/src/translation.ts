import { ThinkingLevel, type GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import catalog from './geminiModels.json' with { type: 'json' }
import contract from './translation.json' with { type: 'json' }
import imageContract from './imageContract.json' with { type: 'json' }
import { jpegSize } from './imageBytes.js'

const nonBlank = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((v) => Boolean(v.trim()) && !v.includes('\0'))
const language = z.enum(['vi', 'en', 'ko', 'ja', 'zh', 'fr', 'de', 'es', 'it', 'pt', 'th'])
export const textRequest = z
  .object({
    sourceLanguage: z.union([language, z.literal('auto')]),
    targetLanguage: language,
    mode: z.enum(['fast', 'quality']),
    style: z
      .object({
        name: nonBlank(100),
        instructions: nonBlank(1500),
        preserveFormatting: z.boolean().default(true),
      })
      .strict(),
    glossary: z
      .array(z.object({ source: nonBlank(200), target: nonBlank(200) }).strict())
      .max(100)
      .default([]),
    sourceContent: nonBlank(10_000),
    inputType: z.literal('text').default('text'),
  })
  .strict()
type Text = z.infer<typeof textRequest>
export const imageRequest = textRequest.omit({ sourceContent: true }).extend({
  inputType: z.literal('image'),
  jpeg: z
    .string()
    .min(4)
    .max(Math.ceil(imageContract.preparedBytes / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((encoded) => {
      if (encoded.length > Math.ceil(imageContract.preparedBytes / 3) * 4) return false
      const bytes = Buffer.from(encoded, 'base64')
      if (
        bytes.length > imageContract.preparedBytes ||
        bytes.toString('base64') !== encoded ||
        bytes.at(-2) !== 255 ||
        bytes.at(-1) !== 217
      )
        return false
      const size = jpegSize(bytes)
      return Boolean(
        size &&
        size.width > 0 &&
        size.height > 0 &&
        Math.max(size.width, size.height) <= imageContract.preparedSide,
      )
    }),
})
type Image = z.infer<typeof imageRequest>
type ServerModels = Pick<GoogleGenAI['models'], 'get' | 'generateContent'>
type Mode = Text['mode'] | 'image'
type Environment = Record<string, string | undefined>

// Only the service operator sets model IDs. The desktop never forwards personal preferences.
export function resolveModel(mode: Mode, env: Environment = process.env) {
  const id =
    env['GEMINI_' + mode.toUpperCase() + '_MODEL'] ??
    catalog.defaults[
      mode === 'image' ? 'imageModel' : mode === 'fast' ? 'fastModel' : 'qualityModel'
    ]
  if (!Object.hasOwn(catalog.models, id)) return null
  const item = catalog.models[id as keyof typeof catalog.models]
  if (!item.structuredOutput || !item.inputs.includes(mode === 'image' ? 'image' : 'text'))
    return null
  if (mode !== 'image' && !item.levels.includes(catalog.thinking[mode])) return null
  return id
}

const warnings = contract.schema.properties.warnings
const wire = z
  .object({
    detectedSourceLanguage: z.string().regex(/^(?:auto|[a-z]{2,3})$/),
    targetLanguage: language,
    translation: nonBlank(100_000),
    warnings: z
      .array(
        z
          .object({
            code: z.string().refine((s) => warnings.items.properties.code.enum.includes(s)),
            message: nonBlank(1000),
          })
          .strict(),
      )
      .max(warnings.maxItems),
  })
  .strict()
const part = z
  .object({
    text: z.string().optional(),
    thought: z.boolean().optional(),
    thoughtSignature: z.string().optional(),
    partMetadata: z.record(z.unknown()).optional(),
  })
  .strict()
const envelope = z.object({
  error: z.never().optional(),
  promptFeedback: z
    .object({ blockReason: z.literal('BLOCK_REASON_UNSPECIFIED').optional() })
    .optional(),
  candidates: z.tuple([
    z.object({
      finishReason: z.literal('STOP'),
      content: z.object({ role: z.literal('model'), parts: z.array(part) }),
    }),
  ]),
})
function invalid(): never {
  throw new Error('INVALID_RESPONSE')
}
function decodeCandidate(response: unknown): unknown {
  const result = envelope.safeParse(response)
  if (!result.success) invalid()
  let raw = ''
  for (const item of result.data.candidates[0].content.parts) {
    if (item.thought) continue
    if (typeof item.text !== 'string' || raw.length + item.text.length > 1_048_576) invalid()
    raw += item.text
  }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    invalid()
  }
  return json
}

export function parseOutput(response: unknown, target: string) {
  const parsed = wire.safeParse(decodeCandidate(response))
  if (!parsed.success || parsed.data.targetLanguage !== target) invalid()
  return normalizeOutput(parsed.data)
}

function normalizeOutput<T extends z.infer<typeof wire>>(output: T) {
  const uncertain =
    output.warnings.some((w) => w.code === 'uncertain_source') ||
    ['und', 'mul', 'zxx'].includes(output.detectedSourceLanguage)
  return {
    ...output,
    detectedSourceLanguage: uncertain ? 'auto' : output.detectedSourceLanguage,
    warnings: output.warnings.map((w) => w.message),
  }
}

export async function translateText(
  models: ServerModels,
  input: Text,
  signal: AbortSignal,
  env: Environment = process.env,
) {
  const { sourceContent, ...options } = input
  const result = await translate(models, options, { sourceContent }, signal, env)
  return result
}

const imageText = z.union([nonBlank(100_000), z.literal('')])
const imageWire = wire.extend({ sourceText: imageText, translation: imageText })

export async function translateImage(
  models: ServerModels,
  input: Image,
  signal: AbortSignal,
  env: Environment = process.env,
) {
  const { jpeg, ...options } = input
  return translate(models, options, { jpeg }, signal, env)
}

async function translate(
  models: ServerModels,
  input: Omit<Text, 'sourceContent'> | Omit<Image, 'jpeg'>,
  content: { sourceContent: string } | { jpeg: string },
  signal: AbortSignal,
  env: Environment,
) {
  signal.throwIfAborted()
  const { mode, sourceLanguage, targetLanguage, style, glossary } = input
  const image = 'jpeg' in content
  const model = resolveModel(image ? 'image' : mode, env)
  if (!model) throw new Error('GEMINI_NOT_CONFIGURED')
  const key = env.GEMINI_API_KEY?.trim()
  const data = JSON.stringify({
    sourceLanguage,
    targetLanguage,
    ...(!image ? content : {}),
    style,
    glossary,
  })
  if (key && (data.includes(key) || (image && Buffer.from(content.jpeg, 'base64').includes(key))))
    invalid()
  const retries = { attempts: 1 }
  const meta = await models.get({
    model,
    config: { abortSignal: signal, httpOptions: { retryOptions: retries, timeout: 8000 } },
  })
  signal.throwIfAborted()
  if (
    meta.name !== 'models/' + model ||
    (meta.thinking !== undefined && meta.thinking !== true) ||
    !Array.isArray(meta.supportedActions) ||
    !meta.supportedActions.every((s) => typeof s === 'string') ||
    !meta.supportedActions.includes('generateContent') ||
    [meta.inputTokenLimit, meta.outputTokenLimit].some(
      (v) => v !== undefined && (!Number.isSafeInteger(v) || v <= 0),
    )
  )
    invalid()
  const schema = contract.schema
  const response = await models.generateContent({
    model,
    contents: [
      {
        role: 'user',
        parts: [
          { text: data },
          ...(image ? [{ inlineData: { mimeType: 'image/jpeg', data: content.jpeg } }] : []),
        ],
      },
    ],
    config: {
      abortSignal: signal,
      httpOptions: {
        retryOptions: retries,
        timeout: image ? imageContract.generationTimeoutMs : 20000,
        extraBody: { store: false },
      },
      systemInstruction:
        (image ? imageContract.instruction : contract.instruction) +
        (mode === 'quality' ? contract.quality : ''),
      candidateCount: 1,
      thinkingConfig: {
        thinkingLevel:
          mode === 'fast' && catalog.thinking.minimalFastModels.includes(model)
            ? ThinkingLevel.MINIMAL
            : z.nativeEnum(ThinkingLevel).parse(catalog.thinking[mode]),
      },
      responseMimeType: 'application/json',
      responseJsonSchema: {
        ...schema,
        properties: {
          ...schema.properties,
          targetLanguage: { type: 'string', enum: [targetLanguage] },
          ...(image ? { sourceText: { type: 'string' } } : {}),
        },
        required: image ? [...schema.required, 'sourceText'] : schema.required,
      },
    },
  })
  signal.throwIfAborted()
  if (image) {
    const parsed = imageWire.safeParse(decodeCandidate(response))
    if (
      !parsed.success ||
      parsed.data.targetLanguage !== targetLanguage ||
      Boolean(parsed.data.sourceText) !== Boolean(parsed.data.translation) ||
      (!parsed.data.sourceText &&
        (parsed.data.detectedSourceLanguage !== 'auto' || parsed.data.warnings.length))
    )
      invalid()
    const result = normalizeOutput(parsed.data)
    if (
      key &&
      [result.sourceText, result.translation, ...result.warnings].some((s) => s.includes(key))
    )
      invalid()
    return result
  }
  const result = parseOutput(response, targetLanguage)
  if (key && [result.translation, ...result.warnings].some((s) => s.includes(key))) invalid()
  return result
}
