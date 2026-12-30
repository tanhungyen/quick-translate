import { expect, it, vi } from 'vitest'
import { PSM, type Worker } from 'tesseract.js'
import { autoOcrLanguages, createAutoRecognizer } from './ocrRecognition'

const reply = (text: string, confidence = 95) => ({ data: { text, confidence } })
function fixture() {
  const worker = {
    recognize: vi.fn().mockResolvedValue(reply('Hello world')),
    reinitialize: vi.fn().mockResolvedValue(undefined),
    setParameters: vi.fn().mockResolvedValue(undefined),
  }
  return { worker, read: createAutoRecognizer(worker as unknown as Worker) }
}
const image = new Blob(['fixture'])
const signal = new AbortController().signal

it('reads Latin text once without reinitializing or adding recognition passes', async () => {
  const { worker, read } = fixture()
  expect((await read(image, signal)).text).toBe('Hello world')
  expect(worker.recognize).toHaveBeenCalledExactlyOnceWith(image)
  expect(worker.setParameters).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      tessedit_pageseg_mode: PSM.AUTO,
    }),
  )
  expect(worker.reinitialize).not.toHaveBeenCalled()
})

it('retries empty layout detection once and leaves blank images empty', async () => {
  const { worker, read } = fixture()
  worker.recognize.mockResolvedValue(reply('', 0))
  expect((await read(image, signal)).text).toBe('')
  expect(worker.recognize).toHaveBeenCalledTimes(2)
  expect(worker.setParameters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    }),
  )
})

it('recovers a badly segmented Japanese line before choosing its model', async () => {
  const { worker, read } = fixture()
  worker.recognize
    .mockResolvedValueOnce(reply('WaRItIERE', 26))
    .mockResolvedValueOnce(reply('翻訳してください。', 93))
    .mockResolvedValueOnce(reply('翻訳してください。', 94))
  expect((await read(image, signal)).text).toBe('翻訳してください。')
  expect(worker.reinitialize).toHaveBeenCalledExactlyOnceWith('jpn')
})

it('refines fragmented Korean and restores all languages for the next image', async () => {
  const { worker, read } = fixture()
  worker.recognize
    .mockResolvedValueOnce(reply('정원\n\n보이', 83))
    .mockResolvedValueOnce(reply('정원이 보이는 방', 90))
    .mockResolvedValueOnce(reply('종 정원이 보이는 방', 77))
    .mockResolvedValueOnce(reply('정원이 보이는 방', 92))
  expect((await read(image, signal)).text).toBe('정원이 보이는 방')
  expect(worker.setParameters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    }),
  )
  await read(new Blob(['next image']), signal)
  expect(worker.reinitialize.mock.calls.map(([models]) => models)).toEqual([
    'kor',
    autoOcrLanguages,
  ])
})

it('checks both Chinese variants and rejects a confident but truncated candidate', async () => {
  const { worker, read } = fixture()
  worker.recognize
    .mockResolvedValueOnce(reply('请保留产品名称和技术资料', 95))
    .mockResolvedValueOnce(reply('产品', 99))
    .mockResolvedValueOnce(reply('請保留產品名稱和技術資料', 94))
  expect((await read(image, signal)).text).toBe('請保留產品名稱和技術資料')
  expect(worker.reinitialize.mock.calls.map(([models]) => models)).toEqual(['chi_sim', 'chi_tra'])
})

it('keeps the broad result for images mixing distinct non-Latin scripts', async () => {
  const { worker, read } = fixture()
  worker.recognize.mockResolvedValue(reply('한국어 日本語 ひらがな'))
  await read(image, signal)
  expect(worker.recognize).toHaveBeenCalledOnce()
  expect(worker.reinitialize).not.toHaveBeenCalled()
})

it('checks cancellation between passes and never schedules a refinement after abort', async () => {
  const { worker, read } = fixture()
  const cancel = new AbortController()
  worker.recognize.mockImplementationOnce(async () => {
    cancel.abort()
    return reply('日本語を読む')
  })
  await expect(read(image, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(worker.reinitialize).not.toHaveBeenCalled()
  expect(worker.recognize).toHaveBeenCalledOnce()
})
