import { isTauri, invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { ScreenAction, ScreenPort, ScreenResult } from '../domain/screen'
import { MAX_IMAGE_BYTES } from '../domain/translation'

const popup = 'screen-result'
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10]

// Tauri's Windows fallback serializes raw IPC as a JSON byte array when the
// custom protocol is blocked. Avoid accepting anything beyond these two forms.
export function readCapture(value: unknown): Blob | null {
  let bytes: Uint8Array<ArrayBuffer>
  if (value instanceof ArrayBuffer) {
    if (value.byteLength > MAX_IMAGE_BYTES) throw new Error()
    bytes = new Uint8Array(value)
  } else if (Array.isArray(value)) {
    if (value.length > MAX_IMAGE_BYTES) throw new Error()
    bytes = new Uint8Array(value.length)
    for (let index = 0; index < value.length; index++) {
      const byte: unknown = value[index]
      if (typeof byte !== 'number' || !Number.isInteger(byte) || byte < 0 || byte > 255)
        throw new Error()
      bytes[index] = byte
    }
  } else throw new Error()
  if (!bytes.length) return null
  if (!pngHeader.every((byte, index) => bytes[index] === byte)) throw new Error()
  return new Blob([bytes], { type: 'image/png' })
}

export function isScreenPopup() {
  return isTauri() && getCurrentWebviewWindow().label === popup
}
const desktop: ScreenPort = {
  register: (key) => invoke('screen_shortcut', { key }),
  async select(locale, hide) {
    return readCapture(await invoke('screen_capture', { locale, hide }))
  },
  show: (destination) => invoke('screen_window', { destination }),
  async subscribe(start, action) {
    const off = await listen('screen-start', start)
    try {
      const stop = await listen<ScreenAction>('screen-action', (event) => action(event.payload))
      return () => {
        off()
        stop()
      }
    } catch (error) {
      off()
      throw error
    }
  },
  publish: (result) => emitTo(popup, 'screen-state', result),
}
export function screenPort() {
  return isTauri() && /Windows/i.test(navigator.userAgent) ? desktop : null
}
export function sendAction(action: Exclude<ScreenAction, 'closed'>) {
  return invoke<void>('screen_action', { action })
}
export function listenResult(receive: (result: ScreenResult) => void) {
  return listen<ScreenResult>('screen-state', (event) => receive(event.payload))
}
