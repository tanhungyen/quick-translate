import { vi } from 'vitest'
import { defaultSettings, builtInStyles } from '../data'
import { storage } from '../storage'
import { beginRecording, completeRecording, invalidateHistoryPrivacy } from './historyRecording'
import * as port from '../infrastructure/history'
import type { TranslationResult } from '../types'
vi.mock('../infrastructure/history', () => ({
  historySupported: vi.fn(() => true),
  historyConsent: vi.fn(() => true),
  beginHistory: vi.fn(async () => 'a'.repeat(32)),
  appendHistory: vi.fn(async () => true),
  setHistoryPrivacy: vi.fn(async () => {}),
}))
const context = () => ({
  settings: { ...defaultSettings },
  style: { ...builtInStyles[0] },
  glossary: [],
})
const result: TranslationResult = {
  requestId: 'result-one',
  translation: 'bản dịch mẫu',
  detectedSourceLanguage: 'en',
  targetLanguage: 'vi',
  warnings: [],
  timing: { totalMs: 12 },
}
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  vi.mocked(port.historySupported).mockReturnValue(true)
  vi.mocked(port.historyConsent).mockReturnValue(true)
  vi.mocked(port.beginHistory).mockResolvedValue('a'.repeat(32))
  vi.mocked(port.appendHistory).mockResolvedValue(true)
})
it.each(['text', 'image', 'screen'] as const)(
  'saves one successful %s result from an immutable request snapshot',
  async (input) => {
    const c = context()
    const ticket = beginRecording(c, 'sample', input)
    c.settings.targetLanguage = 'ja'
    c.style.name = 'Changed'
    await completeRecording(ticket, result, new AbortController().signal)
    expect(port.appendHistory).toHaveBeenCalledExactlyOnceWith(
      'a'.repeat(32),
      expect.objectContaining({
        sourceContent: 'sample',
        translation: result.translation,
        inputType: input,
        styleName: builtInStyles[0].name,
        targetLanguage: 'vi',
      }),
    )
    expect(localStorage.getItem('qt.history')).toBeNull()
  },
)
it('does no IPC when history is disabled', () => {
  vi.mocked(port.historyConsent).mockReturnValue(false)
  expect(beginRecording(context(), 'sample', 'text')).toBeNull()
  expect(port.beginHistory).not.toHaveBeenCalled()
})
it('does no IPC in an unsupported environment', () => {
  vi.mocked(port.historySupported).mockReturnValue(false)
  expect(beginRecording(context(), 'sample', 'text')).toBeNull()
  expect(port.beginHistory).not.toHaveBeenCalled()
})
it('blocks saving when private mode is enabled before translation', () => {
  storage.saveSettings({ ...defaultSettings, privateMode: true })
  expect(beginRecording(context(), 'sample', 'text')).toBeNull()
  expect(port.beginHistory).not.toHaveBeenCalled()
})
it('honors a private session even when disk settings cannot be updated', () => {
  const c = context()
  c.settings.privateMode = true
  expect(beginRecording(c, 'sample', 'text')).toBeNull()
})
it('revokes a pending result through private on and off, including a reopened session', async () => {
  let release!: (s: string) => void
  vi.mocked(port.beginHistory).mockReturnValue(
    new Promise((resolve) => {
      release = resolve
    }),
  )
  const ticket = beginRecording(context(), 'sample', 'text')
  storage.saveSettings({ ...defaultSettings, privateMode: true })
  invalidateHistoryPrivacy(true)
  storage.saveSettings(defaultSettings)
  invalidateHistoryPrivacy(false)
  release('b'.repeat(32))
  await completeRecording(ticket, result, new AbortController().signal)
  expect(port.appendHistory).not.toHaveBeenCalled()
  expect(localStorage.getItem('qt.historyPrivacyEpoch.v1')).toBeTruthy()
  const future = beginRecording(context(), 'next sample', 'text')
  await completeRecording(future, result, new AbortController().signal)
  expect(port.appendHistory).toHaveBeenCalledTimes(1)
})
it('never saves a cancelled request or a denied permit', async () => {
  const aborted = new AbortController()
  const ticket = beginRecording(context(), 'sample', 'text')
  aborted.abort()
  await completeRecording(ticket, result, aborted.signal)
  vi.mocked(port.beginHistory).mockResolvedValue(null)
  await completeRecording(
    beginRecording(context(), 'sample', 'text'),
    result,
    new AbortController().signal,
  )
  expect(port.appendHistory).not.toHaveBeenCalled()
})
it('reports vault failures without storing a plaintext fallback', async () => {
  const failed = vi.fn()
  window.addEventListener('qt-history-error', failed)
  try {
    vi.mocked(port.appendHistory).mockRejectedValue('historyVault')
    await completeRecording(
      beginRecording(context(), 'sample', 'text'),
      result,
      new AbortController().signal,
    )
    expect(failed).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('qt.history')).toBeNull()
  } finally {
    window.removeEventListener('qt-history-error', failed)
  }
})
