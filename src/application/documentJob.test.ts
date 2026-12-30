import { describe, it, expect, vi } from 'vitest'
import { DocumentJob, type DocumentSender } from './documentJob'
import { parseDocument } from '../domain/documents'
import { builtInStyles, defaultSettings } from '../data'
import type { TranslationContext } from './translationOrchestrator'
import type { TextTranslationRequest } from '../types'
import { TranslationError } from '../domain/translation'
const context: TranslationContext = {
  settings: { ...defaultSettings },
  style: builtInStyles.find((s) => s.id === 'neutral')!,
  glossary: [],
}
const answer = (input: TextTranslationRequest) => ({
  requestId: 'test',
  detectedSourceLanguage: 'en',
  targetLanguage: 'vi',
  translation: input.sourceContent,
  warnings: [],
  timing: { totalMs: 1 },
})
describe('sequential document translation', () => {
  it('does no work before start and retries only failed segments', async () => {
    let once = true
    const seen: string[] = []
    const sender: DocumentSender = async (_, input) => {
      seen.push(input.sourceContent)
      if (input.sourceContent === 'Second' && once) {
        once = false
        throw new TranslationError('unavailable')
      }
      return answer(input)
    }
    const job = new DocumentJob(parseDocument('a.txt', 'First\n\nSecond\n\nThird'), sender)
    expect(seen).toEqual([])
    await job.run(context)
    expect(job.getSnapshot().rows.map((r) => r.status)).toEqual(['done', 'error', 'done'])
    expect(() => job.export()).toThrow('fileIncomplete')
    await job.run({ ...context, settings: { ...context.settings, targetLanguage: 'ja' } })
    expect(seen).toEqual(['First', 'Second', 'Third', 'Second'])
    expect(job.export()).toBe('First\n\nSecond\n\nThird')
  })
  it('cancels in-flight work and discards late results, then resumes pending only', async () => {
    let finish: ((value: ReturnType<typeof answer>) => void) | undefined
    const sender = vi.fn<DocumentSender>(async (_, input) =>
      input.sourceContent === 'Second'
        ? new Promise((resolve) => {
            finish = resolve
          })
        : answer(input),
    )
    const job = new DocumentJob(parseDocument('a.txt', 'First\n\nSecond'), sender)
    const run = job.run(context)
    await vi.waitFor(() => expect(sender).toHaveBeenCalledTimes(2))
    job.cancel()
    finish!(answer(sender.mock.calls[1][1]))
    await run
    expect(job.getSnapshot().rows.map((r) => r.status)).toEqual(['done', 'pending'])
    sender.mockImplementation(async (_, input) => answer(input))
    await job.run(context)
    expect(sender).toHaveBeenCalledTimes(3)
    expect(job.export()).toBe('First\n\nSecond')
  })
  it('freezes settings, filters glossary and never sends notes', async () => {
    const sender = vi.fn<DocumentSender>(async (_, input) => answer(input)),
      job = new DocumentJob(parseDocument('a.txt', 'API\n\nLater'), sender)
    const supplied = {
      ...context,
      glossary: [
        { id: 'a', source: 'API', target: 'API', note: 'private note' },
        { id: 'b', source: 'irrelevant', target: 'none' },
      ],
    }
    await job.run(supplied, 'delivery context', 0)
    supplied.settings.targetLanguage = 'ja'
    await job.run(supplied, 'changed', 1)
    expect(sender.mock.calls[0][1].glossary).toEqual([{ source: 'API', target: 'API' }])
    expect(JSON.stringify(sender.mock.calls[0][1])).not.toContain('private note')
    expect(sender.mock.calls[1][1].targetLanguage).toBe('vi')
    expect(sender.mock.calls[1][1].style.instructions).toContain('delivery context')
    supplied.settings.targetLanguage = 'vi'
  })
  it('blocks output with lost protection tokens', async () => {
    const job = new DocumentJob(parseDocument('a.txt', 'Code AB-123'), async (_, input) => ({
      ...answer(input),
      translation: 'lost',
    }))
    await job.run(context)
    expect(job.getSnapshot().rows[0].error).toBe('fileTokens')
    expect(() => job.export()).toThrow()
  })
  it('limits optional reviews and leaves translations unchanged', async () => {
    const sender = vi.fn<DocumentSender>(async (_, input) => answer(input)),
      job = new DocumentJob(parseDocument('a.txt', 'One\n\nTwo\n\nThree'), sender)
    await job.run(context)
    const before = job.export()
    await expect(job.review(11)).rejects.toThrow('invalidRequest')
    await job.review(2)
    expect(sender).toHaveBeenCalledTimes(5)
    expect(job.export()).toBe(before)
    await job.review(2)
    expect(sender).toHaveBeenCalledTimes(6)
  })
  it('keeps subtitle identifiers, settings and timestamp lines exact after translated export', async () => {
    const source =
      'WEBVTT\r\n\r\nid-one\r\n00:01.000 --> 00:02.000 align:start\r\nHello\r\n\r\nid-two\r\n00:02.500 --> 00:04.000\r\nWorld\r\n'
    const job = new DocumentJob(parseDocument('a.vtt', source), async (_, input) => ({
      ...answer(input),
      translation: input.sourceContent === 'Hello' ? 'Xin chào' : 'Thế giới',
    }))
    await job.run(context)
    const out = job.export()
    expect(out.match(/.*-->.*$/gm)).toEqual(source.match(/.*-->.*$/gm))
    expect(parseDocument('out.vtt', out).segments).toEqual(['Xin chào', 'Thế giới'])
  })
})

it('stops the batch at quota errors without sending remaining chunks', async () => {
  const send = vi.fn<DocumentSender>(async () => {
    throw new TranslationError('geminiQuota')
  })
  const job = new DocumentJob(parseDocument('a.txt', 'One\n\nTwo'), send)
  await job.run(context)
  expect(send).toHaveBeenCalledTimes(1)
  expect(job.getSnapshot().rows.map((r) => r.status)).toEqual(['error', 'pending'])
})
