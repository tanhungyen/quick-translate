import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CredentialPort,
  KeyAction,
  KeyOutcome,
  KeyProblem,
  KeyStatus,
} from '../domain/credentials'
import type { Locale } from '../types'

interface KeyState {
  status?: KeyStatus
  pending?: KeyAction
  outcome?: KeyOutcome
  problem?: KeyProblem
}

// Each visit to the BYOK panel starts with a fresh local read. No credential state is persisted here.
export function useGeminiKey(port: CredentialPort, locale: Locale) {
  const [state, setState] = useState<KeyState>({ pending: 'status' })
  const active = useRef(false)
  const initialLocale = useRef(locale)
  const request = useCallback(
    async (action: KeyAction, language: Locale, initial = false) => {
      if (active.current) return
      active.current = true
      setState((last) => ({ status: last.status, pending: action }))
      try {
        const result = await port.request(action, language)
        if (typeof result === 'string') setState({ problem: result })
        else setState({ status: result, outcome: initial ? undefined : result.outcome })
      } catch {
        setState({ problem: 'unavailable' })
      } finally {
        active.current = false
      }
    },
    [port],
  )
  useEffect(() => {
    void request('status', initialLocale.current, true)
  }, [request])
  const refresh = useCallback(() => request('status', locale, true), [locale, request])
  return { ...state, run: (action: KeyAction) => request(action, locale), refresh }
}
