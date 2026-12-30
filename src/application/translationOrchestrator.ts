import { compileStyle, applicableTerms } from '../domain/terminology'
import { connectionId } from '../domain/connections'
import {
  safeError,
  TranslationError,
  type ProviderHealth,
  type ProviderResolver,
  type TranslationFailure,
  type TranslationProvider,
} from '../domain/translation'
import type {
  AppSettings,
  GlossaryTerm,
  HistoryItem,
  ImageTranslationResult,
  ProviderMode,
  TranslationResult,
  TranslationStyle,
} from '../types'
import { abortable } from './cancellation'
import { beginRecording, completeRecording } from './historyRecording'
import { translationTiming, type TranslationTiming } from './translationTiming'
import { modelRoute, type ModelSelection } from '../domain/geminiModels'

import type { ChatProfile } from '../domain/chat'
import type { TextTranslationRequest } from '../types'
type Sender = (
  profile: ChatProfile,
  input: TextTranslationRequest,
  signal: AbortSignal,
) => Promise<TranslationResult>
export interface TranslationContext {
  profile?: ChatProfile
  settings: Pick<
    AppSettings,
    'customId' | 'providerMode' | 'sourceLanguage' | 'targetLanguage' | 'translationMode'
  > &
    Partial<Pick<AppSettings, 'privateMode'>>
  models?: ModelSelection | null
  style: TranslationStyle
  glossary: GlossaryTerm[]
}

type Output =
  | { source: 'history'; value: HistoryItem }
  | {
      source: ProviderMode | 'chat'
      profileId?: string
      profileName?: string
      inputType: 'text'
      value: TranslationResult
      elapsed?: TranslationTiming
    }
  | { source: ProviderMode; inputType: 'image'; value: ImageTranslationResult }

interface TranslationState {
  readonly attempt?: {
    source: ProviderMode | 'chat'
    name?: string
    revision?: string
    profileId?: string
  }
  readonly retryAt?: number
  readonly cancelled?: true
  readonly output: Output | null
  readonly loading: boolean
  readonly problem: TranslationFailure | null
}

const empty: TranslationState = { output: null, loading: false, problem: null }

export function changesTranslation(settings: AppSettings, patch: Partial<AppSettings>) {
  const keys = [
    'providerMode',
    'sourceLanguage',
    'targetLanguage',
    'defaultStyleId',
    'translationMode',
    'privateMode',
  ] as const
  return (
    ('customId' in patch && patch.customId !== settings.customId) ||
    keys.some((key) => patch[key] !== undefined && settings[key] !== patch[key])
  )
}

function options({ settings, style, glossary }: TranslationContext, text: string) {
  const { sourceLanguage, targetLanguage, translationMode: mode } = settings
  const { id, name, instructions, preserveFormatting } = compileStyle(style)
  return {
    sourceLanguage,
    targetLanguage,
    mode,
    style: { id, name, instructions, preserveFormatting },
    glossary: applicableTerms(glossary, text, sourceLanguage, targetLanguage),
  }
}

/** One instance per editor, coordinating provider requests and eligible history records. */
export class TranslationOrchestrator {
  private current: AbortController | null = null
  private state = empty
  private readonly listeners = new Set<() => void>()
  private readonly providers = new Map<string, TranslationProvider | null>()

  constructor(
    private readonly resolve: ProviderResolver,
    private readonly chat?: Sender,
  ) {}

  getSnapshot = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private publish(state: TranslationState) {
    if (state === this.state) return
    this.state = state
    this.listeners.forEach((listener) => listener())
  }

  private provider(mode: ProviderMode) {
    const id = connectionId(mode)
    if (!this.providers.has(id)) {
      const selected = this.resolve(mode)
      this.providers.set(id, selected?.mode === mode ? selected : null)
    }
    return this.providers.get(id)
  }

  isAvailable(mode: ProviderMode) {
    return Boolean(this.provider(mode))
  }

  async healthCheck(
    mode: ProviderMode,
    signal = new AbortController().signal,
  ): Promise<ProviderHealth> {
    signal.throwIfAborted()
    try {
      const provider = this.provider(mode)
      if (!provider) return { ok: false, message: 'unconfigured' }
      return await abortable(signal, () => provider.healthCheck(signal))
    } catch (error) {
      signal.throwIfAborted()
      return { ok: false, message: safeError(error).code }
    }
  }

  translateText(context: TranslationContext, sourceContent: string, start = performance.now()) {
    const recording = beginRecording(context, sourceContent, 'text')
    if (context.settings.customId) {
      const { profile } = context
      if (this.state.output?.source === 'chat' && this.state.output.profileId !== profile?.id)
        this.reset()
      return this.execute(
        'chat',
        async (signal) => {
          if (!profile || profile.id !== context.settings.customId || !this.chat)
            throw new TranslationError('chatChanged')
          const providerStart = performance.now()
          const value = await this.chat(
            profile,
            { ...options(context, sourceContent), inputType: 'text', sourceContent },
            signal,
          )
          void completeRecording(recording, value, signal)
          return {
            source: 'chat',
            profileId: profile.id,
            profileName: profile.config.name,
            elapsed: translationTiming(
              start,
              providerStart,
              'chat',
              value.requestId,
              profile.revision,
            ),
            inputType: 'text',
            value,
          }
        },
        profile?.config.name,
        profile?.revision,
        context.settings.customId,
      )
    }
    return this.run(context.settings.providerMode, async (provider, signal) => {
      const input = {
        ...options(context, sourceContent),
        inputType: 'text' as const,
        sourceContent,
      }
      if (provider.mode === 'byok' && context.models === null)
        throw new TranslationError('geminiModel')
      const providerStart = performance.now()
      const value =
        provider.mode === 'byok' && context.models
          ? await provider.translateText(
              input,
              signal,
              modelRoute(context.models, input.mode).model,
            )
          : await provider.translateText(input, signal)
      void completeRecording(recording, value, signal)
      return {
        source: provider.mode,
        inputType: 'text',
        value,
        elapsed: translationTiming(start, providerStart, provider.mode, value.requestId),
      }
    })
  }

  translateImage(context: TranslationContext, image: Blob) {
    if (context.settings.customId)
      return this.execute('chat', async () => {
        throw new TranslationError('unsupported')
      })
    return this.run(context.settings.providerMode, async (provider, signal) => {
      if (!provider.supportsImages) throw new TranslationError('unsupported')
      if (provider.mode === 'byok' && context.models === null)
        throw new TranslationError('geminiModel')
      const input = { ...options(context, ''), inputType: 'image' as const, image }
      const value =
        provider.mode === 'byok' && context.models
          ? await provider.translateImage(input, signal, context.models.imageModel)
          : await provider.translateImage(input, signal)
      return { source: provider.mode, inputType: 'image', value }
    })
  }

  cancel = () => {
    if (!this.current) return
    this.current.abort()
    this.current = null
    this.publish({ ...this.state, loading: false, cancelled: true })
  }

  reset = () => {
    this.current?.abort()
    this.current = null
    this.publish(empty)
  }

  showQuick(
    source: ProviderMode | 'chat',
    value: TranslationResult | null,
    profileId?: string,
    profileName?: string,
  ) {
    this.reset()
    if (value)
      this.publish({
        ...empty,
        output: { source, inputType: 'text', value, profileId, profileName },
      })
  }

  showHistory(item: HistoryItem) {
    this.reset()
    this.publish({ ...empty, output: { source: 'history', value: item } })
  }

  private async run(
    mode: ProviderMode,
    work: (provider: TranslationProvider, signal: AbortSignal) => Promise<Output>,
  ): Promise<void> {
    return this.execute(mode, (signal) => {
      const provider = this.provider(mode)
      if (!provider) throw new TranslationError('unconfigured')
      return work(provider, signal)
    })
  }
  private async execute(
    mode: ProviderMode | 'chat',
    work: (signal: AbortSignal) => Promise<Output>,
    name?: string,
    revision?: string,
    profileId?: string,
  ) {
    this.current?.abort()
    const controller = new AbortController()
    this.current = controller
    const previous = this.state.output
    const output = previous?.source === mode || previous?.source === 'history' ? previous : null
    const attempt = { source: mode, name, revision, profileId }
    this.publish({ loading: true, problem: null, output, attempt })
    try {
      const result = await abortable(controller.signal, () => work(controller.signal))
      if (this.current !== controller) return
      this.current = null
      this.publish({ ...empty, output: result })
    } catch (error) {
      if (this.current !== controller) return
      this.current = null
      const { code, retryAt } = safeError(error)
      this.publish({ loading: false, output, problem: code, retryAt, attempt })
    }
  }
}
