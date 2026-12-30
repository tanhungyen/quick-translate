import { translateChat } from './infrastructure/chat'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  TranslationOrchestrator,
  type TranslationContext,
} from './application/translationOrchestrator'
import { providerCopy, type CopyKey } from './i18n'
import { createTranslationProvider } from './provider'
import type { TranslationResult, HistoryItem, Locale } from './types'
import { nativeCredentialPort } from './infrastructure/credentials'
import { useLocalGeminiKey } from './application/useGeminiConnection'
import { routeOnce, type Destination } from './domain/connections'

export function useTranslation(
  context: TranslationContext,
  editorVisible: boolean,
  locale: Locale,
) {
  const [engine] = useState(
    () => new TranslationOrchestrator(createTranslationProvider, translateChat),
  )
  const [sourceText, setSourceText] = useState('')
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  useEffect(() => engine.reset, [engine])

  const { providerMode, customId } = context.settings
  useEffect(() => engine.reset(), [engine, customId, context.profile?.revision])
  const supported = customId
    ? context.profile?.id === customId && !!context.profile.config.model
    : engine.isAvailable(providerMode)
  const native = !customId && providerMode === 'byok' && supported
  const { status: local, refresh } = useLocalGeminiKey(
    nativeCredentialPort(),
    native && editorVisible,
    locale,
  )
  useEffect(() => {
    if (
      native &&
      (state.problem === 'geminiNoKey' ||
        state.problem === 'geminiChanged' ||
        state.problem === 'geminiVault')
    )
      refresh()
  }, [native, state.problem, refresh])
  const invalidModel = native && context.models === null
  const available = supported && !invalidModel && (!native || local === 'present')
  // The live local status already explains a missing key. Once restored, never show
  // a stale “no key” message beside an enabled Translate button.
  const problem =
    native && (state.problem === local || state.problem === 'geminiNoKey') ? null : state.problem
  const connection = providerCopy[providerMode]
  const providerHint: CopyKey = customId
    ? 'chatChanged'
    : invalidModel
      ? 'modelsInvalid'
      : native
        ? !editorVisible || local === 'present'
          ? 'geminiSettingsHint'
          : local
        : providerMode === 'managed-proxy' && !available
          ? 'unconfigured'
          : connection.hint
  // Chat returns translation text only. Its echoed "auto" is a request setting.
  const reportedSource =
    context.settings.sourceLanguage === 'auto' &&
    (state.output?.source === 'byok' || state.output?.source === 'managed-proxy')
      ? state.output.value.detectedSourceLanguage
      : null
  const uncertain =
    reportedSource !== null && ['auto', 'und', 'mul', 'zxx'].includes(reportedSource)
  const canTranslate = available && !state.loading && Boolean(sourceText.trim())
  return {
    ...state,
    uncertain,
    detectedSource: uncertain ? null : reportedSource,
    problem,
    sourceText,
    connection,
    providerHint,
    available,
    canTranslate,
    translate: () => {
      if (canTranslate) return engine.translateText(context, sourceText)
    },
    retryWith: (destination: Destination) => {
      if (sourceText.trim() && !state.loading)
        return engine.translateText(
          { ...context, ...routeOnce(context.settings, destination) },
          sourceText,
        )
    },
    cancel: engine.cancel,
    resetResult: engine.reset,
    changeSource(text: string) {
      engine.reset()
      setSourceText(text)
    },
    showQuick(text: string, result: TranslationResult | null, origin?: string, name?: string) {
      setSourceText(text)
      if (
        origin !== undefined &&
        origin !== 'mock' &&
        origin !== 'byok' &&
        origin !== 'managed-proxy'
      )
        engine.showQuick('chat', result, origin, name)
      else engine.showQuick(origin || providerMode, result)
    },
    showHistory(item: HistoryItem) {
      setSourceText(item.sourceContent)
      engine.showHistory(item)
    },
  }
}
