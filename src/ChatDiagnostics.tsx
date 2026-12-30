import { useSyncExternalStore } from 'react'
import { Activity } from 'lucide-react'
import { observeChat, latestChat, clearChat } from './application/chatDiagnostics'
import { t } from './i18n'
import { RetryCountdown } from './TranslationProgress'
import type { Locale } from './types'
const actions = { models: 'diagModels', sample: 'diagSample', translate: 'diagText' } as const
export function ChatDiagnostics({
  locale,
  revision,
  problem,
}: {
  locale: Locale
  revision: string
  problem?: string
}) {
  const info = useSyncExternalStore(observeChat, () => latestChat(revision))
  if (!info || (problem && (info.error !== problem || info.action !== 'translate'))) return null
  return (
    <details className="service-diag chat-diag">
      <summary>
        <Activity size={15} aria-hidden />
        {t(locale, 'chatDiag')}
        {info.status && (
          <b>
            {t(locale, 'diagHttp')} {info.status}
          </b>
        )}
      </summary>
      <dl>
        <div>
          <dt>{t(locale, 'diagOperation')}</dt>
          <dd>{t(locale, actions[info.action])}</dd>
        </div>
        <div>
          <dt>{t(locale, 'chatTime')}</dt>
          <dd>{t(locale, 'diagTime', { count: info.ms })}</dd>
        </div>
        {info.prepareMs != null && (
          <div>
            <dt>{t(locale, 'checkStage')}</dt>
            <dd>{t(locale, 'diagTime', { count: info.prepareMs })}</dd>
          </div>
        )}
        {info.headersMs != null && (
          <div>
            <dt>{t(locale, 'timeToHeaders')}</dt>
            <dd>{t(locale, 'diagTime', { count: info.headersMs })}</dd>
          </div>
        )}
        <div>
          <dt>{t(locale, 'diagCode')}</dt>
          <dd>{info.id.slice(0, 10)}</dd>
        </div>
      </dl>
      {!problem && <p>{t(locale, info.error ?? 'chatVerified')}</p>}
      {info.attempted === false && <p>{t(locale, 'chatNotSent')}</p>}
      {!problem && <RetryCountdown locale={locale} retryAt={info.retryAt} />}
      <footer>
        {t(locale, 'diagScope')}{' '}
        <button type="button" className="text-button" onClick={() => clearChat(revision)}>
          {t(locale, 'diagClear')}
        </button>
      </footer>
    </details>
  )
}
