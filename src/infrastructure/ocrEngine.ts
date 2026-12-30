import { createWorker, OEM } from 'tesseract.js'
import { autoOcrLanguages } from './ocrRecognition'
import workerPath from 'tesseract.js/dist/worker.min.js?url&no-inline'
import corePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url&no-inline'

const data = new Map([
  ['auto', autoOcrLanguages],
  ['vi', 'vie+eng'],
  ['en', 'eng'],
  ['ja', 'jpn+eng'],
  ['ko', 'kor+eng'],
  ['zh', 'chi_sim+chi_tra+eng'],
  ['fr', 'fra'],
  ['de', 'deu'],
  ['es', 'spa'],
  ['it', 'ita'],
  ['pt', 'por'],
  ['th', 'tha+eng'],
])

export async function startOcrEngine(language: string) {
  const languages = data.get(language)
  if (!languages) throw new Error('Unsupported OCR language')
  const base = new URL(import.meta.env.BASE_URL, window.location.href)
  return new Promise<Awaited<ReturnType<typeof createWorker>>>((resolve, reject) => {
    void createWorker(languages, OEM.LSTM_ONLY, {
      workerPath: new URL(workerPath, base).href,
      corePath: new URL(corePath, base).href,
      langPath: new URL('ocr/data', base).href,
      workerBlobURL: false,
      cacheMethod: 'none',
      gzip: false,
      errorHandler: () => reject(new Error('OCR engine failed')),
    }).then(resolve, reject)
  })
}

export { ocrParameters } from './ocrRecognition'
