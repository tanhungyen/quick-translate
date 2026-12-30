import { Database, KeyRound, ShieldCheck, Wifi } from 'lucide-react'
import { t } from './i18n'
import type { AppSettings } from './types'
import './history.css'
export function PrivacyView({
  settings,
  onUpdate,
  onHistory,
  onSettings,
}: {
  settings: AppSettings
  onUpdate: (patch: Partial<AppSettings>) => void
  onHistory: () => void
  onSettings: () => void
}) {
  const { locale, privateMode } = settings
  return (
    <div className="subpage privacy-workspace">
      <header className="page-heading">
        <div>
          <h1>{t(locale, 'privacy')}</h1>
          <p>{t(locale, 'privacySubtitle')}</p>
        </div>
        <ShieldCheck size={28} />
      </header>
      <section className="privacy-private">
        <div>
          <span className="history-badge">
            <ShieldCheck size={15} />
            {t(locale, 'privacyLocalBadge')}
          </span>
          <h2>{t(locale, 'privacyPrivateTitle')}</h2>
          <p>{t(locale, 'privacyPrivateHint')}</p>
          <p className="privacy-online">{t(locale, 'privacyOnline')}</p>
        </div>
        <input
          role="switch"
          type="checkbox"
          checked={privateMode}
          aria-label={t(locale, 'privateMode')}
          onChange={(e) => onUpdate({ privateMode: e.target.checked })}
        />
      </section>
      <div className="privacy-grid">
        <section className="privacy-card">
          <Database size={22} />
          <h2>{t(locale, 'privacyStoredTitle')}</h2>
          <p>{t(locale, 'privacyStoredBody')}</p>
          <p>{t(locale, 'privacyLockBody')}</p>
        </section>
        <section className="privacy-card">
          <Wifi size={22} />
          <h2>{t(locale, 'privacyProvidersTitle')}</h2>
          <ul>
            {(
              [
                'privacyGemini',
                'privacyCustom',
                'privacyProxy',
                'privacyImages',
                'privacyMock',
              ] as const
            ).map((key) => (
              <li key={key}>{t(locale, key)}</li>
            ))}
          </ul>
        </section>
        <section className="privacy-card">
          <ShieldCheck size={22} />
          <h2>{t(locale, 'privacyControlTitle')}</h2>
          <p>{t(locale, 'privacyControlBody')}</p>
        </section>
        <section className="privacy-card">
          <KeyRound size={22} />
          <h2>{t(locale, 'privacyDeleteTitle')}</h2>
          <p>{t(locale, 'privacyDeleteBody')}</p>
          <p>{t(locale, 'privacyKeysDelete')}</p>
          <div className="history-actions">
            <button className="outline-button" onClick={onHistory}>
              {t(locale, 'privacyManageHistory')}
            </button>
            <button className="text-button" onClick={onSettings}>
              {t(locale, 'privacyOpenSettings')}
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
