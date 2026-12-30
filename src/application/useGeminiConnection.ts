import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { testGeminiConnection } from '../infrastructure/geminiNative'
import { createTranslationProvider } from '../provider'
import type { ModelRoute } from '../domain/geminiModels'
import type { CredentialPort } from '../domain/credentials'
import type { Locale } from '../types'

async function testProxyConnection(signal: AbortSignal) {
  const proxy = createTranslationProvider('managed-proxy')
  if (!proxy) return 'unconfigured'
  const health = await proxy.healthCheck(signal)
  return health.ok ? 'setupProxyReady' : health.message
}

type Outcome = Awaited<ReturnType<typeof testGeminiConnection | typeof testProxyConnection>>

export function useGeminiConnection(refreshKey: () => void, route?: ModelRoute | null) {
  return useConnectionTest('byok', refreshKey, route)
}

export function useProxyConnection() {
  return useConnectionTest('managed-proxy')
}

// Both checks are opt-in. Neither can authorize a later translation or send editor data.
function useConnectionTest(
  mode: 'byok' | 'managed-proxy',
  refreshKey?: () => void,
  route?: ModelRoute | null,
) {
  const current = useRef<AbortController | null>(null)
  const [result, setResult] = useState<Outcome | 'geminiChecking' | 'setupProxyChecking' | null>(
    null,
  )
  useEffect(
    () => () => {
      current.current?.abort()
      current.current = null
    },
    [],
  )

  const cancel = () => {
    current.current?.abort()
    current.current = null
    setResult('geminiCancelled')
  }
  const test = async () => {
    if (current.current || (mode === 'byok' && route === null)) return
    const controller = new AbortController()
    current.current = controller
    setResult(mode === 'byok' ? 'geminiChecking' : 'setupProxyChecking')
    try {
      const outcome =
        mode === 'byok'
          ? await testGeminiConnection(controller.signal, route ?? undefined)
          : await testProxyConnection(controller.signal)
      if (current.current !== controller) return
      setResult(outcome)
      if (outcome === 'geminiChanged' || outcome === 'geminiNoKey' || outcome === 'geminiVault') {
        refreshKey?.()
      }
    } catch {
      if (current.current === controller)
        setResult(mode === 'byok' ? 'geminiInvalidReply' : 'unavailable')
    } finally {
      if (current.current === controller) current.current = null
    }
  }
  const reset = useCallback(() => {
    current.current?.abort()
    current.current = null
    setResult(null)
  }, [])
  return { result, test, cancel, reset }
}

// No online work on launch or selection. A fresh local read is the only prerequisite for
// enabling Translate. Rust checks the actual credential again on every network operation.
export function useLocalGeminiKey(port: CredentialPort | null, active: boolean, locale: Locale) {
  const [generation, refresh] = useReducer((n: number) => n + 1, 0)
  const [status, setStatus] = useState<
    'keyChecking' | 'geminiNoKey' | 'geminiVault' | 'geminiBusy' | 'present'
  >('keyChecking')
  useEffect(() => {
    if (!active || !port) {
      setStatus('keyChecking')
      return
    }
    let ignore = false
    let reading = false
    const read = async () => {
      if (ignore || reading) return
      reading = true
      try {
        const result = await port.request('status', locale)
        if (ignore) return
        if (typeof result === 'string') setStatus(result === 'busy' ? 'geminiBusy' : 'geminiVault')
        else setStatus(result.configured ? 'present' : 'geminiNoKey')
      } catch {
        if (!ignore) setStatus('geminiVault')
      } finally {
        reading = false
      }
    }
    // Defer one microtask so a StrictMode remount cannot contend with its own vault read.
    setStatus('keyChecking')
    queueMicrotask(() => void read())
    window.addEventListener('focus', read)
    return () => {
      ignore = true
      window.removeEventListener('focus', read)
    }
  }, [active, port, locale, generation])
  return { status, refresh }
}
