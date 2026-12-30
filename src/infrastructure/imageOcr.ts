import { abortable } from '../application/cancellation'
import type { Worker as OcrWorker } from 'tesseract.js'

export function createImageReader() {
  let worker: OcrWorker | undefined
  let ready: Promise<OcrWorker> | undefined
  let autoRead: ReturnType<typeof import('./ocrRecognition').createAutoRecognizer> | undefined
  const lifetime = new AbortController()

  async function initialize(language: string) {
    const { startOcrEngine, ocrParameters } = await import('./ocrEngine')
    lifetime.signal.throwIfAborted()
    const next = await startOcrEngine(language)
    if (lifetime.signal.aborted) {
      await next.terminate()
      throw new Error('OCR reader closed')
    }
    worker = next
    await worker.setParameters(ocrParameters)
    if (language === 'auto') {
      const { createAutoRecognizer } = await import('./ocrRecognition')
      autoRead = createAutoRecognizer(next)
    }
    return worker
  }

  return {
    read(image: Blob, language: string, signal: AbortSignal) {
      const deadline = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(30_000)])
      return abortable(deadline, async () => {
        const active = await (ready ??= initialize(language))
        deadline.throwIfAborted()
        const data = autoRead
          ? await autoRead(image, deadline)
          : (await active.recognize(image)).data
        return data.text.trim()
      })
    },
    close() {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      void worker?.terminate()
      worker = undefined
      ready = undefined
      autoRead = undefined
    },
  }
}
