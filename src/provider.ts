import type { TranslationProvider } from './domain/translation'
import { GeminiDirectProvider, type NativeGeminiPort } from './infrastructure/geminiDirect'
import { nativeGeminiPort } from './infrastructure/geminiNative'
import { MockTranslationProvider } from './infrastructure/mock'
import { ProxyTranslationProvider } from './infrastructure/proxy'
import type { ProviderMode } from './types'

export { MockTranslationProvider, ProxyTranslationProvider, GeminiDirectProvider }
export { TranslationError, type TranslationProvider } from './domain/translation'

const proxyAddress = import.meta.env.VITE_PROXY_URL ?? 'http://127.0.0.1:8787'
export function proxyOrigin() {
  try {
    return new URL(proxyAddress).origin
  } catch {
    return undefined
  }
}

// Browsers never receive a direct Gemini transport. A desktop translation verifies access first.
export function createTranslationProvider(
  mode: ProviderMode,
  proxyUrl: string = proxyAddress,
  native?: NativeGeminiPort,
): TranslationProvider | null {
  if (mode === 'mock') return new MockTranslationProvider()
  if (mode === 'byok') {
    const direct = native ?? nativeGeminiPort()
    return direct ? new GeminiDirectProvider(direct) : null
  }
  if (mode !== 'managed-proxy') return null
  try {
    return new ProxyTranslationProvider(proxyUrl)
  } catch {
    return null
  }
}
