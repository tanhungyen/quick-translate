import { beforeEach, describe, expect, it, vi } from 'vitest'
import { builtInStyles, defaultSettings } from '../data'
import { defaultModels } from '../domain/geminiModels'
import { TranslationError } from '../domain/translation'
import { translateChat } from '../infrastructure/chat'
vi.mock('../infrastructure/chat', () => ({ translateChat: vi.fn() }))
import { createImageReader } from '../infrastructure/imageOcr'
import { prepareImage } from '../infrastructure/prepareImage'
import { createTranslationProvider } from '../provider'
import { translateRegion, type ScreenContext } from './translateRegion'

vi.mock('../infrastructure/prepareImage', () => ({ prepareImage: vi.fn() }))
vi.mock('../infrastructure/imageOcr', () => ({ createImageReader: vi.fn() }))
vi.mock('../provider', () => ({ createTranslationProvider: vi.fn() }))

const raw = new Blob(['raw'], { type: 'image/png' })
const image = new Blob(['prepared'], { type: 'image/jpeg' })
const context: ScreenContext = {
  settings: { ...defaultSettings, providerMode: 'managed-proxy', sourceLanguage: 'en' },
  style: builtInStyles[0],
  glossary: [],
  models: null,
}
const reader = { read: vi.fn(), close: vi.fn() }
const engine = {
  mode: 'managed-proxy' as const,
  supportsImages: true,
  translateText: vi.fn(),
  translateImage: vi.fn(),
  healthCheck: vi.fn(),
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prepareImage).mockResolvedValue({ image, width: 200, height: 80 })
  vi.mocked(createImageReader).mockReturnValue(reader)
  vi.mocked(createTranslationProvider).mockReturnValue(engine)
  reader.read.mockResolvedValue('Hello!')
  engine.translateText.mockResolvedValue({
    translation: 'Xin chào!',
    detectedSourceLanguage: 'en',
    warnings: [],
  })
})

describe('local OCR before screen translation', () => {
  it('passes only recognized text and translation settings across the provider boundary', async () => {
    const report = vi.fn()
    const signal = new AbortController().signal
    await translateRegion(raw, context, signal, report)
    expect(prepareImage).toHaveBeenCalledExactlyOnceWith(raw, signal)
    expect(reader.read).toHaveBeenCalledExactlyOnceWith(image, 'en', signal)
    expect(reader.close).toHaveBeenCalledOnce()
    expect(engine.translateText).toHaveBeenCalledExactlyOnceWith(
      {
        inputType: 'text',
        sourceContent: 'Hello!',
        sourceLanguage: 'en',
        targetLanguage: 'vi',
        mode: 'fast',
        style: context.style,
        glossary: [],
      },
      signal,
      undefined,
    )
    expect(engine.translateImage).not.toHaveBeenCalled()
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ translation: 'Xin chào!' }))
  })

  it.each(['geminiTimeout', 'geminiServerTimeout', 'geminiCheckTimeout'] as const)(
    'keeps the preview and OCR on %s without automatically resending',
    async (problem) => {
      const report = vi.fn()
      const signal = new AbortController().signal
      const byok: ScreenContext = {
        ...context,
        settings: { ...context.settings, providerMode: 'byok' },
        models: defaultModels,
      }
      vi.mocked(createTranslationProvider).mockReturnValue({ ...engine, mode: 'byok' })
      engine.translateText.mockRejectedValueOnce(new TranslationError(problem))
      await translateRegion(raw, byok, signal, report)
      expect(engine.translateText).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ inputType: 'text', sourceContent: 'Hello!' }),
        signal,
        defaultModels.fastModel,
      )
      expect(engine.translateImage).not.toHaveBeenCalled()
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({
          original: 'Hello!',
          preview: expect.stringMatching(/^data:image\/jpeg;base64,/),
          problem,
        }),
      )
      expect(report.mock.lastCall?.[0]).not.toHaveProperty('progress')
      expect(report.mock.lastCall?.[0]).not.toHaveProperty('translation')
    },
  )

  it('ignores a response that arrives after the user cancels translation', async () => {
    const controller = new AbortController()
    const report = vi.fn()
    engine.translateText.mockImplementationOnce(async () => {
      controller.abort(new Error('Canceled'))
      return { translation: 'Late', detectedSourceLanguage: 'en', warnings: [] }
    })
    await expect(translateRegion(raw, context, controller.signal, report)).rejects.toThrow(
      'Canceled',
    )
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 'translating' }))
    expect(report.mock.calls.some(([state]) => state.translation)).toBe(false)
  })

  it('reuses the same preview and recognized text after throttling, but reads again for a new source language', async () => {
    const report = vi.fn()
    const signal = new AbortController().signal
    const retryAt = Date.now() + 60_000
    engine.translateText.mockRejectedValueOnce(new TranslationError('geminiRateLimit', retryAt))
    await translateRegion(raw, context, signal, report)
    const failed = report.mock.lastCall![0]
    expect(failed).toMatchObject({ original: 'Hello!', problem: 'geminiRateLimit', retryAt })
    report.mockClear()
    await translateRegion(
      raw,
      { ...context, settings: { ...context.settings, targetLanguage: 'fr' } },
      signal,
      report,
      failed,
    )
    expect(report.mock.calls.map(([v]) => v.progress)).toEqual(['translating', undefined])
    expect(report.mock.lastCall![0]).toMatchObject({
      original: 'Hello!',
      preview: failed.preview,
      target: 'fr',
      translation: 'Xin chào!',
    })
    expect(report.mock.lastCall![0].retryAt).toBeUndefined()
    expect(prepareImage).toHaveBeenCalledOnce()
    expect(reader.read).toHaveBeenCalledOnce()
    reader.read.mockResolvedValueOnce('Another source')
    await translateRegion(
      raw,
      { ...context, settings: { ...context.settings, sourceLanguage: 'fr' } },
      signal,
      report,
      failed,
    )
    expect(reader.read).toHaveBeenCalledTimes(2)
    expect(engine.translateText).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceContent: 'Another source', sourceLanguage: 'fr' }),
      signal,
      undefined,
    )
    expect(engine.translateImage).not.toHaveBeenCalled()
  })

  it('makes no provider call when the selected crop has no text', async () => {
    reader.read.mockResolvedValue('  ')
    const report = vi.fn()
    await translateRegion(raw, context, new AbortController().signal, report)
    expect(reader.close).toHaveBeenCalledOnce()
    expect(createTranslationProvider).not.toHaveBeenCalled()
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ problem: 'imageNoText' }))
  })

  it('drops OCR completing after cancellation and still closes the reader', async () => {
    const controller = new AbortController()
    const report = vi.fn()
    reader.read.mockImplementation(async () => {
      controller.abort(new Error('Canceled'))
      return 'Old text'
    })
    await expect(translateRegion(raw, context, controller.signal, report)).rejects.toThrow(
      'Canceled',
    )
    expect(reader.close).toHaveBeenCalledOnce()
    expect(createTranslationProvider).not.toHaveBeenCalled()
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ progress: 'imageOcrReading' }),
    )
  })
})

it('routes screen OCR to the selected custom profile without image data or legacy fallback', async () => {
  const profile = {
    id: 'a'.repeat(32),
    revision: 'b'.repeat(32) + '-0',
    configured: false,
    config: { name: 'Office', base: 'https://example.org', quality: '', model: 'm' },
  }
  const settings = { ...context.settings, customId: profile.id }
  const report = vi.fn(),
    signal = new AbortController().signal
  await translateRegion(raw, { ...context, settings }, signal, report)
  expect(translateChat).not.toHaveBeenCalled()
  vi.mocked(translateChat).mockResolvedValue({
    translation: 'Result',
    detectedSourceLanguage: 'auto',
    targetLanguage: 'vi',
    warnings: [],
    requestId: 'abc',
    timing: { totalMs: 1 },
  })
  await translateRegion(raw, { ...context, settings, profile }, signal, report)
  expect(createTranslationProvider).not.toHaveBeenCalled()
  expect(translateChat).toHaveBeenCalledOnce()
  const args = vi.mocked(translateChat).mock.calls[0]
  expect(args[0]).toBe(profile)
  expect(args[1]).toMatchObject({ sourceContent: 'Hello!', inputType: 'text' })
  expect(args[1]).not.toHaveProperty('image')
  expect(report).toHaveBeenLastCalledWith(
    expect.objectContaining({ provider: 'chat', profileName: 'Office', translation: 'Result' }),
  )
})
