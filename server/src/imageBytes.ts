export interface ImageDimensions {
  width: number
  height: number
}

export function jpegSize(data: Uint8Array): ImageDimensions | undefined {
  if (data[0] !== 255 || data[1] !== 216) return
  for (let offset = 2; offset + 4 < data.length;) {
    if (data[offset++] !== 255) return
    while (data[offset] === 255) offset++
    const marker = data[offset++]
    if (marker === 218 || marker === 217 || offset + 2 > data.length) return
    const length = 256 * data[offset] + data[offset + 1]
    if (length < 2 || offset + length > data.length) return
    if (
      [192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) &&
      length >= 8
    ) {
      return {
        height: 256 * data[offset + 3] + data[offset + 4],
        width: 256 * data[offset + 5] + data[offset + 6],
      }
    }
    offset += length
  }
}

export function imageHeader(data: Uint8Array): (ImageDimensions & { type: string }) | undefined {
  if (data.length < 24) return
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const tag = (value: string, offset: number) =>
    [...value].every((char, i) => data[offset + i] === char.charCodeAt(0))
  if (
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    tag('IHDR', 12) &&
    view.getUint32(8) === 13
  )
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  if (tag('RIFF', 0) && tag('WEBP', 8) && view.getUint32(4, true) + 8 === data.length) {
    if (
      tag('VP8X', 12) &&
      data.length >= 30 &&
      view.getUint32(16, true) === 10 &&
      !(data[20] & 2)
    ) {
      const u24 = (p: number) => data[p] + data[p + 1] * 256 + data[p + 2] * 65536
      return { type: 'image/webp', width: 1 + u24(24), height: 1 + u24(27) }
    }
    if (tag('VP8L', 12) && data.length >= 26 && data[20] === 47) {
      const bits = view.getUint32(21, true)
      return {
        type: 'image/webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      }
    }
    if (
      tag('VP8 ', 12) &&
      data.length >= 30 &&
      data[23] === 0x9d &&
      data[24] === 1 &&
      data[25] === 0x2a
    )
      return {
        type: 'image/webp',
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      }
  }
  const jpeg = jpegSize(data)
  if (jpeg) return { type: 'image/jpeg', ...jpeg }
}
