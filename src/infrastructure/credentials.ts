import { invoke, isTauri } from '@tauri-apps/api/core'
import { parseReceipt, type CredentialPort, type KeyProblem } from '../domain/credentials'

function safeProblem(error: unknown): KeyProblem {
  switch (error) {
    case 'busy':
    case 'changed':
    case 'readFailed':
    case 'writeFailed':
    case 'deleteFailed':
    case 'unverified':
    case 'dialogFailed':
      return error
    default:
      return 'unavailable'
  }
}

const windowsPort: CredentialPort = {
  async request(action, locale) {
    try {
      const result = await invoke<unknown>('gemini_key', { action, locale })
      return parseReceipt(action, result)
    } catch (error) {
      return safeProblem(error)
    }
  },
}

export function nativeCredentialPort(): CredentialPort | null {
  return isTauri() ? windowsPort : null
}
