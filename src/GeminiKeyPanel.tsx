import { Cpu, ChevronRight, KeyRound, RefreshCw, Trash2, Wifi, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useGeminiConnection } from './application/useGeminiConnection'
import { useGeminiKey } from './application/useGeminiKey'
import type { CredentialPort, KeyOutcome, KeyProblem } from './domain/credentials'
import { t, type CopyKey } from './i18n'
import { nativeCredentialPort } from './infrastructure/credentials'
import type { Locale } from './types'
import { modelName, type ModelRoute } from './domain/geminiModels'
import { ModelSettings, type ModelPreferences } from './ModelSettings'

const messages: Record<KeyOutcome | KeyProblem, CopyKey> = {
  checked: 'keyChecked',
  saved: 'keySaved',
  replaced: 'keyReplaced',
  deleted: 'keyDeleted',
  cancelled: 'keyCancelled',
  busy: 'keyBusy',
  changed: 'keyChanged',
  readFailed: 'keyReadFailed',
  writeFailed: 'keyWriteFailed',
  deleteFailed: 'keyDeleteFailed',
  unverified: 'keyUnverified',
  dialogFailed: 'keyDialogFailed',
  unavailable: 'keyFailure',
}

interface PanelProps {
  locale: Locale
  route?: ModelRoute | null
  preferences?: ModelPreferences
  onSetupReady?: (ready: boolean) => void
}

export function GeminiKeyPanel({ locale, onSetupReady, route, preferences }: PanelProps) {
  const port = nativeCredentialPort()
  return (
    <section className="settings-section key-panel" aria-labelledby="gemini-key-title">
      <div className="key-heading">
        <KeyRound size={17} aria-hidden />
        <h2 id="gemini-key-title">{t(locale, 'keyTitle')}</h2>
      </div>
      {port ? (
        <KeyControls
          route={route}
          preferences={preferences}
          port={port}
          locale={locale}
          onSetupReady={onSetupReady}
        />
      ) : (
        <p>{t(locale, 'keyWindowsOnly')}</p>
      )}
      {onSetupReady && (
        <p className="setup-vault">{t(locale, port ? 'setupVault' : 'setupBrowser')}</p>
      )}
    </section>
  )
}

function KeyControls({
  port,
  locale,
  onSetupReady,
  route,
  preferences,
}: PanelProps & { port: CredentialPort }) {
  const { status, pending, outcome, problem, run: runLocal, refresh } = useGeminiKey(port, locale)
  const [editing, setEditing] = useState(false)
  const connection = useGeminiConnection(refresh, route)
  const testing = connection.result === 'geminiChecking'
  const busy = Boolean(pending) || testing
  const ready = Boolean(status?.configured) && !busy
  useLayoutEffect(() => {
    onSetupReady?.(ready)
    return () => onSetupReady?.(false)
  }, [ready, onSetupReady])
  const { reset } = connection
  const selection = preferences?.current
  // Keep the trigger mounted so the native dialog can restore keyboard focus on close.
  useLayoutEffect(() => {
    setEditing(false)
    reset()
  }, [selection, route?.model, route?.mode, reset])
  useEffect(() => {
    if (busy) return
    const onFocus = () => {
      reset()
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [busy, refresh, reset])
  const run = (action: Parameters<typeof runLocal>[0]) => {
    connection.reset()
    void runLocal(action)
  }
  const onlineError =
    connection.result &&
    !['geminiConnected', 'geminiCancelled', 'geminiChecking'].includes(connection.result)
  return (
    <>
      <div className="key-controls" aria-busy={busy}>
        <div className="key-state" aria-live="polite" aria-atomic="true">
          {pending ? (
            t(locale, pending === 'status' ? 'keyChecking' : 'keyPending')
          ) : status ? (
            <>
              {t(locale, status.configured ? 'keyStored' : 'keyMissing')}
              {status.configured && <code>{status.masked}</code>}
            </>
          ) : (
            t(locale, 'keyUnknown')
          )}
        </div>
        <div className="key-actions">
          {status && (
            <button
              className={status.configured ? 'outline-button' : 'outline-button key-primary'}
              disabled={busy}
              onClick={() => run(status.configured ? 'replace' : 'save')}
            >
              {t(locale, status.configured ? 'keyReplace' : 'keySave')}
            </button>
          )}
          <button className="outline-button" disabled={busy} onClick={() => run('status')}>
            <RefreshCw size={14} aria-hidden />
            {t(locale, 'keyCheck')}
          </button>
          {status?.configured && !onSetupReady && (
            <button className="danger-button" disabled={busy} onClick={() => run('delete')}>
              <Trash2 size={14} aria-hidden />
              {t(locale, 'keyDelete')}
            </button>
          )}
        </div>
      </div>
      {status?.configured && route !== null ? (
        <div className="gemini-check">
          <p id="gemini-test-hint">
            {t(locale, 'geminiCheckHint')}
            {onSetupReady && route && <strong> {modelName(route.model)}</strong>}
          </p>
          <button
            type="button"
            className="outline-button key-primary"
            aria-describedby="gemini-test-hint"
            disabled={Boolean(pending)}
            onClick={testing ? connection.cancel : connection.test}
          >
            {testing ? <X size={15} aria-hidden /> : <Wifi size={15} aria-hidden />}
            {t(locale, testing ? 'cancel' : 'geminiTest')}
          </button>
        </div>
      ) : (
        <p>
          {t(locale, route === null ? 'modelsInvalid' : onSetupReady ? 'setupByokHint' : 'keyHint')}
        </p>
      )}
      {connection.result ? (
        <p
          role={onlineError ? 'alert' : 'status'}
          className={connection.result === 'geminiConnected' ? 'gemini-connected' : undefined}
        >
          {t(locale, connection.result === 'geminiNoKey' ? 'keyChanged' : connection.result)}
        </p>
      ) : problem ? (
        <p role="alert">{t(locale, messages[problem])}</p>
      ) : outcome ? (
        <p role="status">{t(locale, messages[outcome])}</p>
      ) : null}
      {preferences && (
        <div className="model-shortcut">
          <div className="model-current">
            <Cpu size={16} aria-hidden />
            <strong>{t(locale, 'modelsTitle')}</strong>
            {route && (
              <span>
                {t(locale, route.mode)} · {modelName(route.model)}
              </span>
            )}
          </div>
          <button
            type="button"
            className="text-button model-trigger"
            disabled={busy}
            onClick={() => {
              connection.reset()
              setEditing(true)
            }}
          >
            {t(locale, 'modelsOpen')}
            <ChevronRight size={15} aria-hidden />
          </button>
          {editing && (
            <ModelSettings
              locale={locale}
              preferences={preferences}
              ready={ready}
              onRefresh={refresh}
              onClose={() => setEditing(false)}
            />
          )}
        </div>
      )}
    </>
  )
}
