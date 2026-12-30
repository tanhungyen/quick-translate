import { describe, expect, it } from 'vitest'
import { MAX_IMAGE_BYTES } from '../domain/translation'
import { readCapture } from './screen'

const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]

describe('screen capture IPC', () => {
  it('accepts a PNG header in binary and JSON responses', () => {
    for (const payload of [new Uint8Array(png).buffer, png]) {
      expect(readCapture(payload)).toMatchObject({ type: 'image/png', size: png.length })
    }
  })

  it('handles cancel in both IPC transports', () => {
    expect(readCapture(new ArrayBuffer(0))).toBeNull()
    expect(readCapture([])).toBeNull()
  })

  it('rejects invalid signatures, malformed byte arrays and oversized responses', () => {
    for (const payload of [
      null,
      '',
      { bytes: png },
      png.slice(0, 7),
      [0, ...png.slice(1)],
      [...png, 256],
      [...png, -1],
      [...png, 0.5],
      [...png, '0'],
      new ArrayBuffer(MAX_IMAGE_BYTES + 1),
      new Array(MAX_IMAGE_BYTES + 1),
    ]) {
      expect(() => readCapture(payload)).toThrow()
    }
  })
})
