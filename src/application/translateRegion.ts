import { compileStyle, applicableTerms } from '../domain/terminology'
import type { AppSettings, GlossaryTerm, TranslationStyle } from '../types'
import { chatOcrProvider } from './ocrProvider'
import type { ChatProfile } from '../domain/chat'
import type { ScreenResult } from '../domain/screen'
import type { ModelSelection } from '../domain/geminiModels'
import { modelRoute } from '../domain/geminiModels'
import { MAX_TEXT_LENGTH, safeError } from '../domain/translation'
import { createTranslationProvider } from '../provider'
import { createImageReader } from '../infrastructure/imageOcr'
import { prepareImage } from '../infrastructure/prepareImage'
import { translationTiming } from './translationTiming'
import { beginRecording, completeRecording } from './historyRecording'

export type ScreenContext = {
  profile?: ChatProfile
  settings: AppSettings
  models: ModelSelection | null
  style: TranslationStyle
  glossary: GlossaryTerm[]
}

function preview(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error())
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(image)
  })
}
// Only the main window owns the original capture, provider and cancellation signal.
export async function translateRegion(
  blob: Blob,
  context: ScreenContext,
  signal: AbortSignal,
  report: (result: ScreenResult) => void,
  cached?: Pick<ScreenResult, 'preview' | 'original' | 'source'>,
  session?: ReturnType<typeof createImageReader>,
) {
  const { settings, models, style, glossary } = context
  const recording = beginRecording(context, '', 'screen')
  const start = performance.now()
  let ocr: number | 'reused' = 'reused'
  const {
    providerMode: provider,
    locale,
    theme,
    sourceLanguage: source,
    targetLanguage: target,
    translationMode: mode,
  } = settings
  const result: ScreenResult = {
    provider: settings.customId ? 'chat' : provider,
    profileName: context.profile?.config.name,
    locale,
    theme,
    source,
    target,
  }
  const send = (part: Partial<ScreenResult>) => {
    signal.throwIfAborted()
    report({ ...result, ...part })
  }
  if (
    settings.customId &&
    (context.profile?.id !== settings.customId || !context.profile.config.model)
  )
    return send({ problem: 'chatChanged' })
  if (cached?.source === source && cached.preview && cached.original?.trim()) {
    result.preview = cached.preview
    result.original = cached.original
  } else {
    send({ progress: 'imagePreparing' })
    const prepared = await prepareImage(blob, signal)
    signal.throwIfAborted()
    if ('error' in prepared) return send({ problem: prepared.error })
    result.preview = await preview(prepared.image)
    send({ progress: 'imageOcrReading' })
    const reader = session ?? createImageReader()
    try {
      const readStart = performance.now()
      result.original = await reader.read(prepared.image, source, signal)
      ocr = performance.now() - readStart
    } catch {
      return send({ problem: 'imageOcrError' })
    } finally {
      if (!session) reader.close()
    }
  }
  signal.throwIfAborted()
  if (!result.original.trim()) return send({ problem: 'imageNoText' })
  if (result.original.length > MAX_TEXT_LENGTH) return send({ problem: 'imageOcrTooLong' })
  if (!settings.customId && provider === 'byok' && !models)
    return send({ problem: 'modelsInvalid' })
  const engine =
    settings.customId && context.profile
      ? chatOcrProvider(context.profile)
      : createTranslationProvider(provider)
  if (!engine) return send({ problem: 'unconfigured' })
  send({ progress: 'translating' })
  try {
    const providerStart = performance.now()
    const answer = await engine.translateText(
      {
        inputType: 'text',
        sourceContent: result.original,
        sourceLanguage: source,
        targetLanguage: target,
        mode,
        style: compileStyle(style),
        glossary: applicableTerms(glossary, result.original, source, target),
      },
      signal,
      !settings.customId && provider === 'byok' && models
        ? modelRoute(models, mode).model
        : undefined,
    )
    signal.throwIfAborted()
    if (recording) recording.snapshot.sourceContent = result.original
    void completeRecording(recording, answer, signal)
    send({
      translation: answer.translation,
      elapsed: translationTiming(
        start,
        providerStart,
        result.provider,
        answer.requestId,
        context.profile?.revision,
        ocr,
      ),
      warnings: answer.warnings,
      source: answer.detectedSourceLanguage,
    })
  } catch (error) {
    const { code, retryAt } = safeError(error)
    send({ problem: code, retryAt })
  }
}
