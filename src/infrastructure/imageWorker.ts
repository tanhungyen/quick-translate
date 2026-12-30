import { imageHeader } from '../../server/src/imageBytes'
import limits from '../../server/src/imageContract.json'

self.onmessage = async (event: MessageEvent<Blob>) => {
  const file = event.data
  try {
    if (file.size > limits.inputBytes) return self.postMessage({ error: 'imageSizeError' })
    const header = imageHeader(new Uint8Array(await file.arrayBuffer()))
    if (!header) return self.postMessage({ error: 'imageTypeError' })
    const { width, height, type } = header
    if (
      !width ||
      !height ||
      Math.max(width, height) > limits.inputSide ||
      width * height > limits.inputPixels
    )
      return self.postMessage({ error: 'imageDimensionsError' })

    const bitmap = await createImageBitmap(new Blob([file], { type }), {
      imageOrientation: 'from-image',
    })
    try {
      if (
        !bitmap.width ||
        !bitmap.height ||
        Math.max(bitmap.width, bitmap.height) > limits.inputSide ||
        bitmap.width * bitmap.height > limits.inputPixels
      )
        return self.postMessage({ error: 'imageDimensionsError' })
      let scale = Math.min(1, limits.preparedSide / Math.max(bitmap.width, bitmap.height))
      const canvas = new OffscreenCanvas(1, 1)
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw new Error()
      for (const quality of [0.94, 0.9, 0.87]) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const image = await canvas.convertToBlob({ type: 'image/jpeg', quality })
        if (image.type === 'image/jpeg' && image.size <= limits.preparedBytes) {
          self.postMessage({ image, width: canvas.width, height: canvas.height })
          return
        }
        scale *= 0.75
      }
      self.postMessage({ error: 'imageSizeError' })
    } finally {
      bitmap.close()
    }
  } catch {
    self.postMessage({ error: 'imageReadError' })
  }
}
