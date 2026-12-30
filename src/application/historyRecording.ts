import type { HistoryItem, InputType, TranslationResult } from '../types'
import type { TranslationContext } from './translationOrchestrator'
import {
  appendHistory,
  beginHistory,
  historyConsent,
  historySupported,
  setHistoryPrivacy,
} from '../infrastructure/history'
import { storage } from '../storage'
import { newId } from '../utils'
const epochKey = 'qt.historyPrivacyEpoch.v1'
function epoch() {
  try {
    return localStorage.getItem(epochKey) ?? ''
  } catch {
    return null
  }
}
function report() {
  window.dispatchEvent(new Event('qt-history-error'))
}
export function invalidateHistoryPrivacy(privateMode: boolean) {
  try {
    localStorage.setItem(epochKey, newId())
  } catch {
    report()
  }
  if (historyConsent()) void setHistoryPrivacy(privateMode).catch(report)
}
export function beginRecording(
  context: TranslationContext,
  sourceContent: string,
  inputType: InputType,
) {
  if (
    !historySupported() ||
    !historyConsent() ||
    storage.settings().privateMode ||
    context.settings.privateMode
  )
    return null
  const revision = epoch()
  if (revision === null) return null
  const snapshot = {
    sourceContent,
    sourceLanguage: context.settings.sourceLanguage,
    mode: context.settings.translationMode,
    styleName: context.style.name,
    inputType,
  }
  const permit = beginHistory().catch(() => {
    report()
    return null
  })
  return { revision, snapshot, permit }
}
export async function completeRecording(
  ticket: ReturnType<typeof beginRecording>,
  result: TranslationResult,
  signal: AbortSignal,
) {
  if (!ticket) return
  const token = await ticket.permit
  if (
    !token ||
    signal.aborted ||
    storage.settings().privateMode ||
    !historyConsent() ||
    epoch() !== ticket.revision
  )
    return
  const item: HistoryItem = {
    ...result,
    ...ticket.snapshot,
    id: newId(),
    createdAt: new Date().toISOString(),
    isFavorite: false,
  }
  try {
    await appendHistory(token, item)
  } catch {
    report()
  }
}
