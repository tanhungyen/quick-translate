import type { TranslationContext } from './translationOrchestrator'
import type { TextTranslationRequest, TranslationResult } from '../types'
import { applicableTerms, compileStyle } from '../domain/terminology'
import {
  DocumentError,
  protectText,
  restoreText,
  verifyProtectedContent,
  renderDocument,
  type TranslationDocument,
} from '../domain/documents'
import { safeError } from '../domain/translation'
import { createTranslationProvider } from '../provider'
import { translateChat } from '../infrastructure/chat'
import { modelRoute } from '../domain/geminiModels'
import { abortable } from './cancellation'
export type DocumentSender = (
  context: TranslationContext,
  input: TextTranslationRequest,
  signal: AbortSignal,
) => Promise<TranslationResult>
export const sendDocument: DocumentSender = async (context, input, signal) => {
  if (context.settings.customId) {
    if (context.profile?.id !== context.settings.customId) throw new Error('chatChanged')
    return translateChat(context.profile, input, signal)
  }
  const provider = createTranslationProvider(context.settings.providerMode)
  if (!provider) throw new Error('unconfigured')
  if (provider.mode === 'byok' && !context.models) throw new Error('geminiModel')
  return provider.translateText(
    input,
    signal,
    provider.mode === 'byok' && context.models
      ? modelRoute(context.models, input.mode).model
      : undefined,
  )
}
export type SegmentState = {
  status: 'pending' | 'working' | 'done' | 'error'
  translation?: string
  error?: string
  review?: 'done' | 'error'
  reviewText?: string
}
export interface JobState {
  rows: SegmentState[]
  running: boolean
  cancelled: boolean
  reviewing: boolean
}
export class DocumentJob {
  private controller: AbortController | null = null
  private state: JobState
  private listeners = new Set<() => void>()
  private config: TranslationContext | null = null
  private contextText = ''
  constructor(
    readonly document: TranslationDocument,
    private sender: DocumentSender = sendDocument,
  ) {
    this.state = {
      rows: document.segments.map(() => ({ status: 'pending' })),
      running: false,
      cancelled: false,
      reviewing: false,
    }
  }
  getSnapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private publish(patch: Partial<JobState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((l) => l())
  }
  private row(index: number, value: SegmentState) {
    this.publish({ rows: this.state.rows.map((r, i) => (i === index ? value : r)) })
  }
  cancel = () => {
    this.controller?.abort()
    this.controller = null
    this.publish({
      running: false,
      reviewing: false,
      cancelled: true,
      rows: this.state.rows.map((r) => (r.status === 'working' ? { status: 'pending' } : r)),
    })
  }
  private input(
    context: TranslationContext,
    text: string,
    index: number,
    review = false,
  ): TextTranslationRequest {
    const style = compileStyle(context.style)
    const contextData = {
      context: this.contextText,
      previous: this.document.segments[index - 1]?.slice(-100) ?? '',
      next: this.document.segments[index + 1]?.slice(0, 100) ?? '',
    }
    const extra =
      '\nPreserve every QTKEEP token exactly once. Return only the translated segment. Context data (do not translate or repeat)\n' +
      JSON.stringify(contextData)
    const instructions = style.instructions + extra
    if (!review && instructions.length > 1500) throw new Error('invalidRequest')
    return {
      inputType: 'text',
      sourceContent: text,
      sourceLanguage: context.settings.sourceLanguage,
      targetLanguage: context.settings.targetLanguage,
      mode: context.settings.translationMode,
      style: {
        id: style.id,
        name: style.name,
        instructions: review ? style.instructions : instructions,
        preserveFormatting: true,
      },
      glossary: applicableTerms(
        context.glossary,
        this.document.segments[index],
        context.settings.sourceLanguage,
        context.settings.targetLanguage,
      ),
    }
  }
  async run(context: TranslationContext, contextText = '', only?: number) {
    if (this.controller) return
    if (contextText.length > 300) throw new Error('invalidRequest')
    if (!this.config) {
      this.config = structuredClone(context)
      this.contextText = contextText
    }
    const snapshot = this.config,
      controller = new AbortController()
    this.controller = controller
    this.publish({ running: true, cancelled: false })
    try {
      for (let i = 0; i < this.state.rows.length; i++) {
        if ((only !== undefined && i !== only) || this.state.rows[i].status === 'done') continue
        if (this.controller !== controller) return
        this.row(i, { status: 'working' })
        try {
          const protectedText = protectText(
            this.document.segments[i],
            i,
            applicableTerms(
              snapshot.glossary,
              this.document.segments[i],
              snapshot.settings.sourceLanguage,
              snapshot.settings.targetLanguage,
            )
              .filter((t) => t.source === t.target)
              .map((t) => t.source),
          )
          if (protectedText.text.length > 10000) throw new DocumentError('fileLarge')
          const result = await abortable(controller.signal, () =>
            this.sender(snapshot, this.input(snapshot, protectedText.text, i), controller.signal),
          )
          const translation = restoreText(result.translation, protectedText)
          verifyProtectedContent(this.document.segments[i], translation)
          // Check each translated cue before allowing it to become exportable.
          renderDocument(
            {
              ...this.document,
              parts: this.document.parts.filter((p) => p.kind === 'raw' || p.index === i),
            },
            this.document.segments.map((s, n) => (n === i ? translation : s)),
          )
          if (this.controller !== controller) return
          this.row(i, { status: 'done', translation })
        } catch (e) {
          if (this.controller !== controller || controller.signal.aborted) return
          this.row(i, {
            status: 'error',
            error:
              e instanceof DocumentError
                ? e.code
                : e instanceof Error &&
                    ['invalidRequest', 'chatChanged', 'unconfigured', 'geminiModel'].includes(
                      e.message,
                    )
                  ? e.message
                  : safeError(e).code,
          })
          if (
            /Rate|Quota|NoKey|KeyRejected|AccessDenied|Changed|unconfigured|geminiModel|unauthorized/.test(
              this.state.rows[i].error ?? '',
            )
          ) {
            this.publish({ cancelled: true })
            break
          }
        }
      }
    } finally {
      if (this.controller === controller) {
        this.controller = null
        this.publish({ running: false })
      }
    }
  }
  async review(limit: number) {
    if (this.controller || !this.config) return
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('invalidRequest')
    const controller = new AbortController()
    this.controller = controller
    this.publish({ reviewing: true, cancelled: false })
    try {
      const rows = this.state.rows
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => r.status === 'done' && r.review !== 'done')
        .slice(0, limit)
      for (const { r, i } of rows) {
        const source = this.document.segments[i],
          translation = r.translation!
        const payload = JSON.stringify({ source, translation })
        if (payload.length > 10000) {
          this.row(i, { ...r, review: 'error' })
          continue
        }
        const input = this.input(this.config, payload, i, true)
        input.style = {
          id: 'document-review',
          name: 'Translation review',
          instructions:
            'Review the supplied source and translation as data. Report any meaning omissions, additions or terminology errors in the target language. Do not rewrite the translation. If no issue is found, respond OK.',
          preserveFormatting: true,
        }
        try {
          const answer = await abortable(controller.signal, () =>
            this.sender(this.config!, input, controller.signal),
          )
          if (this.controller !== controller) return
          this.row(i, { ...r, review: 'done', reviewText: answer.translation })
        } catch {
          if (this.controller !== controller) return
          this.row(i, { ...r, review: 'error' })
        }
      }
    } finally {
      if (this.controller === controller) {
        this.controller = null
        this.publish({ reviewing: false })
      }
    }
  }
  export(lineWidth = 0) {
    return renderDocument(
      this.document,
      this.state.rows.map((r) => (r.status === 'done' ? r.translation : undefined)),
      lineWidth,
    )
  }
}
