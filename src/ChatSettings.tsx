import { useState, useEffect, useRef } from 'react'
import { KeyRound, Copy, Trash2, Play, ListChecks } from 'lucide-react'
import type { Locale } from './types'
import { t, type CopyKey } from './i18n'
import type { Profiles } from './application/useProfiles'
import { chatModel, type ChatProfile, type ChatConfig } from './domain/chat'
import { safeError } from './domain/translation'
import { ChatDiagnostics } from './ChatDiagnostics'
import { requestChat } from './infrastructure/chat'

export function ChatSettings({
  locale,
  profile,
  initial,
  catalog,
  active,
  quality,
  pick,
  duplicate,
  activate,
}: {
  locale: Locale
  profile?: ChatProfile
  initial?: ChatConfig
  catalog: Profiles
  active: boolean
  quality: boolean
  pick: (id: string) => void
  duplicate: (draft: ChatConfig) => void
  activate: () => void
}) {
  const l = (key: CopyKey) => t(locale, key)
  const [draft, setDraft] = useState(
    profile?.config ?? initial ?? { name: '', base: '', model: '', quality: '' },
  )
  const [models, setModels] = useState<string[]>([])
  const [status, setStatus] = useState<{
    key: CopyKey
    ms: number
    sample?: string
    failed?: boolean
    charge?: boolean
  }>()
  const [testing, setTesting] = useState(false)
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  const busy = catalog.busy || testing
  const dirty =
    !profile ||
    Object.keys(draft).some(
      (k) => draft[k as keyof ChatConfig] !== profile.config[k as keyof ChatConfig],
    )
  const ready = profile && !dirty
  const https = profile?.config.base.startsWith('https://')
  const ask = (key: CopyKey) =>
    window.confirm([l(key), profile?.config.name, profile?.config.base].join('\n'))
  async function save() {
    const config = {
      name: draft.name.trim(),
      base: draft.base.trim(),
      model: draft.model.trim(),
      quality: draft.quality.trim(),
    }
    if (profile?.configured && config.base !== profile.config.base && !ask('chatReplace')) return
    const id = await catalog.edit({ action: 'save', profile, config })
    if (id) pick(id)
  }
  async function test(sample: boolean) {
    if (!profile || dirty || busy || task.current) return
    const name = chatModel(profile, quality)
    if (
      sample &&
      !window.confirm([l('chatConfirm'), profile.config.name, profile.config.base, name].join('\n'))
    )
      return
    const controller = new AbortController()
    task.current = controller
    setTesting(true)
    setStatus(undefined)
    const start = performance.now()
    try {
      const { value, ms } = await requestChat(
        profile,
        controller.signal,
        sample ? { action: 'sample', quality } : { action: 'models' },
      )
      if (Array.isArray(value)) {
        setModels(value)
        setStatus({
          key: !value.length
            ? 'chatEmpty'
            : !name || value.includes(name)
              ? 'chatFound'
              : 'chatNotFound',
          ms,
        })
      } else setStatus({ key: 'chatOk', ms, sample: value })
    } catch (error) {
      setStatus({
        key: controller.signal.aborted ? 'chatCancelled' : safeError(error).code,
        ms: Math.round(performance.now() - start),
        failed: true,
        charge: sample,
      })
    } finally {
      task.current = null
      setTesting(false)
    }
  }
  function field(key: keyof ChatConfig, label: CopyKey, max: number, placeholder?: string) {
    return (
      <label>
        {l(label)}
        <input
          required={key === 'name' || key === 'base' || (active && key === 'model')}
          maxLength={max}
          spellCheck={false}
          autoComplete="off"
          value={draft[key]}
          placeholder={placeholder}
          list={key === 'model' || key === 'quality' ? 'chat-models' : undefined}
          onChange={(e) => {
            setDraft({ ...draft, [key]: e.target.value })
            setStatus(undefined)
            if (key === 'base') setModels([])
          }}
        />
      </label>
    )
  }
  return (
    <form
      className="chat-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && dirty) void save()
      }}
    >
      <fieldset disabled={busy}>
        {!profile && !initial && !draft.base && (
          <div className="chat-presets">
            <strong>
              {l('chatPreset')} · {l('chatLocal')}
            </strong>
            {['http://127.0.0.1:1234/v1', 'http://127.0.0.1:11434/v1'].map((base) => (
              <button
                className="outline-button"
                type="button"
                key={base}
                onClick={() => setDraft({ ...draft, base })}
              >
                {new URL(base).host}
              </button>
            ))}
            <small>{l('chatPresetHelp')}</small>
          </div>
        )}
        <div className="chat-pair">
          <label>
            {l('chatProtocol')}
            <input readOnly value={l('chatApi')} />
          </label>
          {field('name', 'chatName', 60)}
        </div>
        {field('base', 'chatBase', 512, 'https://example.com/v1')}
        <small>{l('chatInfo')}</small>
        <div className="chat-pair">
          {field('model', 'chatModel', 200, l('chatOptional'))}
          {field('quality', 'chatQuality', 200, l('chatSame'))}
        </div>
        <datalist id="chat-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        {models.length > 0 && (
          <label>
            {l('chatList')}
            <select
              value={models.includes(draft.model) ? draft.model : ''}
              onChange={(e) => {
                setDraft({ ...draft, model: e.target.value })
                setStatus(undefined)
              }}
            >
              <option disabled value="">
                {l('chatModel')}
              </option>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
        {ready && !draft.model && <small>{l('chatNeedModel')}</small>}
        {draft.model && (!draft.quality || draft.quality === draft.model) && (
          <small>{l('chatShared')}</small>
        )}
        <div className="chat-actions chat-key">
          <KeyRound size={16} />
          <strong>{l('chatKey')}</strong>
          {ready ? (
            <>
              <span>{l(profile.configured ? 'chatSaved' : 'chatNoKey')}</span>
              {https && (
                <button
                  type="button"
                  className="outline-button"
                  onClick={() => void catalog.edit({ action: 'key', profile, vi: locale === 'vi' })}
                >
                  {l(profile.configured ? 'chatChange' : 'chatSet')}
                </button>
              )}
              {profile.configured && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    if (ask('chatClear')) void catalog.edit({ action: 'clear', profile })
                  }}
                >
                  {l('chatForget')}
                </button>
              )}
            </>
          ) : (
            <span>{l('chatFirst')}</span>
          )}
        </div>
        <div className="chat-actions">
          {dirty ? (
            <>
              <button className="outline-button chat-primary">{l('chatSave')}</button>
              <button
                className="text-button"
                type="button"
                onClick={() => (profile ? setDraft(profile.config) : pick(''))}
              >
                {l('cancel')}
              </button>
            </>
          ) : (
            <>
              {!active && !!draft.model && (
                <button type="button" className="outline-button chat-primary" onClick={activate}>
                  {l('chooseDefault')}
                </button>
              )}
              <button type="button" className="outline-button" onClick={() => void test(false)}>
                <ListChecks size={15} />
                {l('chatTest')}
              </button>
              <button
                type="button"
                disabled={!draft.model}
                className="outline-button"
                onClick={() => void test(true)}
              >
                <Play size={14} />
                {l('chatSample')}
              </button>
            </>
          )}
        </div>
      </fieldset>
      {ready && !testing && <ChatDiagnostics locale={locale} revision={profile.revision} />}
      {testing && <span role="status">{l('chatTry')}</span>}
      {testing && (
        <button type="button" className="text-button" onClick={() => task.current?.abort()}>
          {l('cancel')}
        </button>
      )}
      {status && (
        <div className="chat-feedback" role={status.failed ? 'alert' : 'status'}>
          {l(status.key)} · {status.ms} ms {status.charge && l('chatCharge')}
          {status.sample && <p>{status.sample}</p>}
        </div>
      )}
      {ready && (
        <footer className="chat-actions">
          <button
            type="button"
            disabled={busy}
            className="text-button"
            onClick={() => duplicate({ ...draft, name: '' })}
          >
            <Copy size={14} />
            {l('chatCopy')}
          </button>
          {active ? (
            <small>{l('chatKeep')}</small>
          ) : (
            <button
              type="button"
              disabled={busy}
              className="text-button chat-delete"
              onClick={async () => {
                if (
                  ask('chatRemove') &&
                  (await catalog.edit({ action: 'delete', profile })) !== undefined
                )
                  pick('')
              }}
            >
              <Trash2 size={14} />
              {l('chatDelete')}
            </button>
          )}
        </footer>
      )}
    </form>
  )
}
