import { useState } from 'react'
import { PanelsTopLeft } from 'lucide-react'
import { t } from './i18n'
import type { Locale } from './types'
import type { DesktopControls } from './application/useDesktop'

export function DesktopSettings({
  controls,
  locale,
}: {
  controls: DesktopControls
  locale: Locale
}) {
  const { preferences, status, issue, startup, startupIssue, busy, change, changeStartup } =
    controls
  const [draft, setDraft] = useState(preferences.quickShortcut)
  return (
    <section className="settings-section screen-settings desktop-settings">
      <div className="settings-section-heading">
        <PanelsTopLeft size={18} />
        <h2>{t(locale, 'quickDesktop')}</h2>
      </div>
      <div className="setting-row">
        <strong>
          {t(locale, 'quickShortcut')} · {status?.activeShortcut || t(locale, 'screenOff')}
        </strong>
        <div className="screen-tools">
          <input
            aria-label={t(locale, 'quickShortcut')}
            maxLength={16}
            disabled={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Backspace' || event.key === 'Delete') {
                event.preventDefault()
                setDraft('')
                return
              }
              if (
                !/^[a-z0-9]$/i.test(event.key) ||
                Number(event.ctrlKey) + Number(event.altKey) + Number(event.shiftKey) < 2
              )
                return
              event.preventDefault()
              setDraft(
                [
                  event.ctrlKey && 'Ctrl',
                  event.altKey && 'Alt',
                  event.shiftKey && 'Shift',
                  event.key.toUpperCase(),
                ]
                  .filter(Boolean)
                  .join('+'),
              )
            }}
          />
          <button
            className="outline-button"
            disabled={busy}
            onClick={() => void change({ quickShortcut: draft.trim() })}
          >
            {t(locale, 'save')}
          </button>
          <button
            className="text-button"
            disabled={busy || !preferences.quickShortcut}
            onClick={() => {
              setDraft('')
              void change({ quickShortcut: '' })
            }}
          >
            {t(locale, 'screenDisable')}
          </button>
        </div>
      </div>
      <p className="provider-notice">{t(locale, 'quickShortcutHelp')}</p>
      {issue && (
        <p role="alert" className="screen-alert">
          {t(locale, issue)}
        </p>
      )}
      {(
        [
          ['quickAlwaysOnTop', 'quickAlwaysOnTop'],
          ['closeToTray', 'quickCloseToTray'],
          ['openQuickOnLaunch', 'quickOpenOnLaunch'],
        ] as const
      ).map(([key, label]) => (
        <label className="setting-row" key={key}>
          <strong>{t(locale, label)}</strong>
          <input
            type="checkbox"
            checked={preferences[key]}
            disabled={busy || (key === 'closeToTray' && !status?.trayAvailable)}
            onChange={(event) => void change({ [key]: event.target.checked })}
          />
        </label>
      ))}
      <label className="setting-row">
        <strong>{t(locale, 'quickStartup')}</strong>
        <input
          type="checkbox"
          checked={startup ?? false}
          disabled={busy || startup === undefined}
          onChange={(event) => void changeStartup(event.target.checked)}
        />
      </label>
      {startupIssue && (
        <p role="alert" className="screen-alert">
          {t(locale, 'quickStartupFailed')}
        </p>
      )}
    </section>
  )
}
