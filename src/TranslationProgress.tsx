import { useEffect, useState } from 'react'
import { t } from './i18n'
import type { Locale } from './types'

export function TranslationProgress({
  locale,
  gemini,
  updating = false,
}: {
  locale: Locale
  gemini: boolean
  updating?: boolean
}) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    function tick() {
      setSeconds(Math.floor((Date.now() - start) / 1000))
      timer = window.setTimeout(tick, 1000)
    }
    let timer = window.setTimeout(tick, 12_000)
    return () => window.clearTimeout(timer)
  }, [])
  if (seconds < 12) return t(locale, updating ? 'updating' : 'translating')
  return (
    <span>
      <span>{t(locale, gemini ? 'geminiWaiting' : 'chatTry')}</span>{' '}
      <span role="timer" aria-live="off">
        {t(locale, 'waitingSeconds', { count: seconds })}
      </span>
    </span>
  )
}

export function RetryCountdown({ locale, retryAt }: { locale: Locale; retryAt?: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!retryAt) return
    let timer: number | undefined
    function tick() {
      const time = Date.now()
      setNow(time)
      const remaining = retryAt! - time
      if (remaining > 0) timer = window.setTimeout(tick, remaining % 1000 || 1000)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [retryAt])
  if (!retryAt) return null
  const count = Math.ceil((retryAt - now) / 1000)
  return (
    <p className="retry-countdown" role="timer" aria-live="off">
      {count > 0 ? t(locale, 'waitBeforeRetry', { count }) : t(locale, 'retryReady')}
    </p>
  )
}
