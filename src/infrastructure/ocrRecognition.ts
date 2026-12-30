import { PSM, type Worker } from 'tesseract.js'

export const autoOcrLanguages = 'vie+eng+jpn+kor+chi_sim+chi_tra+fra+deu+spa+ita+por+tha'
export const ocrParameters = {
  tessedit_pageseg_mode: PSM.AUTO,
  preserve_interword_spaces: '1',
  user_defined_dpi: '300',
}

function refinement(text: string) {
  const korean = /\p{Script=Hangul}/u.test(text)
  const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
  const chinese = /\p{Script=Han}/u.test(text)
  const thai = /\p{Script=Thai}/u.test(text)
  if (Number(korean) + Number(japanese) + Number(thai) > 1) return []
  if (korean) return ['kor']
  if (japanese) return ['jpn']
  // shortcut: Han-only Japanese is ambiguous; choose its source manually when needed.
  if (chinese && !thai) return ['chi_sim', 'chi_tra']
  return []
}

const characters = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

export function createAutoRecognizer(worker: Worker) {
  let current = autoOcrLanguages
  return async (image: Parameters<Worker['recognize']>[0], signal: AbortSignal) => {
    async function read(models: string, mode: PSM) {
      signal.throwIfAborted()
      if (current !== models) {
        await worker.reinitialize(models)
        signal.throwIfAborted()
        current = models
      }
      await worker.setParameters({ ...ocrParameters, tessedit_pageseg_mode: mode })
      signal.throwIfAborted()
      const result = await worker.recognize(image)
      signal.throwIfAborted()
      return result.data
    }

    let broad = await read(autoOcrLanguages, PSM.AUTO)
    if (!broad.text.trim() || broad.confidence < 80 || /\n\s*\n/u.test(broad.text.trim())) {
      const block = await read(autoOcrLanguages, PSM.SINGLE_BLOCK)
      if (
        !broad.text.trim() ||
        (block.confidence > broad.confidence &&
          (broad.confidence < 80 || characters(block.text) >= characters(broad.text) * 0.75))
      )
        broad = block
    }
    let best: typeof broad | undefined
    for (const models of refinement(broad.text)) {
      let candidate = await read(models, PSM.SINGLE_BLOCK)
      if (candidate.confidence < 85) {
        const sparse = await read(models, PSM.SPARSE_TEXT)
        if (sparse.confidence > candidate.confidence) candidate = sparse
      }
      // Reject a confident result that dropped a substantial part of a mixed image.
      if (characters(candidate.text) < Math.max(1, characters(broad.text) * 0.75)) continue
      if (!best || candidate.confidence > best.confidence) best = candidate
    }
    return best ?? broad
  }
}
