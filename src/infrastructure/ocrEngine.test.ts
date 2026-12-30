import { beforeEach, expect, it, vi } from 'vitest'
import { createWorker, OEM } from 'tesseract.js'
import { startOcrEngine } from './ocrEngine'
import { autoOcrLanguages } from './ocrRecognition'
import { languages } from '../data'

vi.mock('tesseract.js', async (original) => ({
  ...(await original<typeof import('tesseract.js')>()),
  createWorker: vi.fn().mockResolvedValue({}),
}))
beforeEach(() => vi.clearAllMocks())

it('loads all twelve local models for auto and keeps every explicit language available', async () => {
  await startOcrEngine('auto')
  expect(new Set(autoOcrLanguages.split('+')).size).toBe(12)
  expect(createWorker).toHaveBeenCalledWith(
    autoOcrLanguages,
    OEM.LSTM_ONLY,
    expect.objectContaining({ gzip: false, cacheMethod: 'none', workerBlobURL: false }),
  )
  for (const language of languages.filter(({ code }) => code !== 'auto')) {
    await startOcrEngine(language.code)
  }
  expect(createWorker).toHaveBeenCalledTimes(12)
  expect(vi.mocked(createWorker).mock.calls[1][0]).toBe('vie+eng')
  for (const [, , options] of vi.mocked(createWorker).mock.calls) {
    expect(options?.langPath).toMatch(/^http:\/\/localhost(?::\d+)?\/ocr\/data$/u)
  }
})

it('rejects unknown language input before starting a worker', async () => {
  await expect(startOcrEngine('../unknown')).rejects.toThrow('Unsupported OCR language')
  expect(createWorker).not.toHaveBeenCalled()
})
