import { useState, useEffect, useCallback } from 'react'
import { chatSupported, editChat, type Edit } from '../infrastructure/chat'
import { safeError, type TranslationFailure } from '../domain/translation'
import type { ChatProfile } from '../domain/chat'
export function useProfiles() {
  const [profiles, setProfiles] = useState<ChatProfile[]>([])
  const [error, setError] = useState<TranslationFailure>()
  const [busy, setBusy] = useState(false)
  const edit = useCallback(async (op: Edit) => {
    setBusy(true)
    try {
      const result = await editChat(op)
      setProfiles(result.profiles)
      if (op.action !== 'list') {
        try {
          localStorage.setItem('qt.profileChange', crypto.randomUUID())
        } catch {
          /* Native revisions still reject stale requests. */
        }
      }
      setError(undefined)
      return result.selected
    } catch (e) {
      setError(safeError(e).code)
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  const supported = chatSupported()
  useEffect(() => {
    if (!supported) return
    const timer = setTimeout(() => void edit({ action: 'list' }), 0)
    return () => clearTimeout(timer)
  }, [supported, edit])
  return { profiles, edit, busy, error, supported }
}
export type Profiles = ReturnType<typeof useProfiles>
