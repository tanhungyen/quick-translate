import { imageHeader, jpegSize } from '../../server/src/imageBytes'

it('recognizes header bytes and dimensions independently of a file name or MIME claim', () => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 4, 0, 0, 0, 2, 0,
  ])
  expect(imageHeader(png)).toEqual({ type: 'image/png', width: 1024, height: 512 })
  png[0] = 0
  expect(imageHeader(png)).toBeUndefined()
  const jpeg = Uint8Array.from([255, 216, 255, 192, 0, 8, 8, 0, 8, 0, 16, 3, 255, 217])
  expect(jpegSize(jpeg)).toEqual({ width: 16, height: 8 })
  expect(jpegSize(jpeg.slice(0, 9))).toBeUndefined()
})

it('reads static extended WebP dimensions and rejects animation or an inconsistent RIFF length', () => {
  const webp = new Uint8Array(30)
  webp.set(Array.from('RIFF', (c) => c.charCodeAt(0)))
  webp[4] = 22
  webp.set(
    Array.from('WEBPVP8X', (c) => c.charCodeAt(0)),
    8,
  )
  webp[16] = 10
  webp[24] = 31
  webp[27] = 63
  expect(imageHeader(webp)).toEqual({ type: 'image/webp', width: 32, height: 64 })
  webp[20] = 2
  expect(imageHeader(webp)).toBeUndefined()
  webp[20] = 0
  webp[4] = 2
  expect(imageHeader(webp)).toBeUndefined()
})

it('finds the lossy WebP frame signature after the three-byte frame tag', () => {
  const webp = new Uint8Array(32)
  webp.set(Array.from('RIFF', (c) => c.charCodeAt(0)))
  webp[4] = 24
  webp.set(
    Array.from('WEBPVP8 ', (c) => c.charCodeAt(0)),
    8,
  )
  webp.set([0x10, 0, 0, 0x9d, 1, 0x2a, 160, 0, 80, 0], 20)
  expect(imageHeader(webp)).toEqual({ type: 'image/webp', width: 160, height: 80 })
  webp[23] = 0
  expect(imageHeader(webp)).toBeUndefined()
})
