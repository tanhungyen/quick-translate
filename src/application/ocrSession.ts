import { useLayoutEffect, useMemo } from 'react'
import { createImageReader } from '../infrastructure/imageOcr'

type Reader = ReturnType<typeof createImageReader>
const idleLimit = 60_000

// A session belongs to just one workspace. Only a completed read can be reused.
// No images or recognized strings are keyed or cached here.
export function createOcrSession(privateMode: boolean): Reader {
  let current: Reader | undefined
  let language: string | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  let expiresAt = 0

  function close() {
    clearTimeout(idle)
    idle = undefined
    current?.close()
    current = undefined
    language = undefined
  }

  return {
    close,
    async read(image, source, signal) {
      signal.throwIfAborted()
      if (source !== language || !idle || Date.now() >= expiresAt) close()
      clearTimeout(idle)
      idle = undefined
      language = source
      const reader = (current ??= createImageReader())
      try {
        const text = await reader.read(image, source, signal)
        signal.throwIfAborted()
        if (current !== reader) throw new DOMException('Reader closed', 'AbortError')
        if (!privateMode) {
          expiresAt = Date.now() + idleLimit
          idle = setTimeout(close, idleLimit)
        }
        return text
      } finally {
        // Errors, timeouts, cancellation and private reads release the worker.
        if (current === reader && !idle) close()
      }
    },
  }
}

export function useOcrSession(source: string, privateMode: boolean) {
  const session = useMemo(() => createOcrSession(privateMode), [privateMode])
  useLayoutEffect(() => session.close, [session, source])
  return session
}
