import { abortable } from '../application/cancellation'
import limits from '../../server/src/imageContract.json'
export type ImageProblem =
  'imageTypeError' | 'imageSizeError' | 'imageDimensionsError' | 'imageReadError'
export type PreparedImage = { image: Blob; width: number; height: number }
type Reply = PreparedImage | { error: ImageProblem }

export async function prepareImage(file: Blob, signal: AbortSignal): Promise<Reply> {
  signal.throwIfAborted()
  if (file.size > limits.inputBytes) return { error: 'imageSizeError' }
  let worker: Worker | undefined
  try {
    const task = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' })
    worker = task
    return await abortable(
      signal,
      () =>
        new Promise<Reply>((resolve) => {
          task.onmessage = (event: MessageEvent<Reply>) => resolve(event.data)
          task.onerror = () => resolve({ error: 'imageReadError' })
          task.postMessage(file)
        }),
    )
  } catch {
    signal.throwIfAborted()
    return { error: 'imageReadError' }
  } finally {
    worker?.terminate()
  }
}
