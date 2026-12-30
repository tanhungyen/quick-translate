import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import App from './App'
import { t, type CopyKey } from './i18n'
import { storage } from './storage'
import { defaultSettings } from './data'
import { editChat, requestChat, translateChat } from './infrastructure/chat'
import { builtInStyles } from './data'
import { TranslationOrchestrator } from './application/translationOrchestrator'
vi.mock('@tauri-apps/api/core', async (orig) => ({
  ...(await orig<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))
vi.mock('./infrastructure/chat', async (orig) => ({
  ...(await orig<typeof import('./infrastructure/chat')>()),
  chatSupported: () => true,
}))
const button = (k: CopyKey) => screen.getByRole('button', { name: t('vi', k) })
const field = (k: CopyKey, value: string) =>
  fireEvent.change(screen.getByLabelText(t('vi', k)), { target: { value } })
const config = { name: 'Home', model: 'team/m.2:fast', base: 'https://example.org/v1', quality: '' }
const p = { id: 'a'.repeat(32), revision: 'b'.repeat(32) + '-0', configured: false, config }
const call = vi.mocked(invoke)
beforeEach(() => {
  localStorage.clear()
  storage.saveSettings({ ...defaultSettings, locale: 'vi', providerMode: 'mock' })
  call.mockReset()
})
it('saves without activation, duplicates without credentials, reopens and translates only with the selected connection', async () => {
  let saved = false
  call.mockImplementation(async (cmd, args) => {
    if (cmd !== 'chat_request' || !args || !('action' in args)) throw Error()
    if (args.action === 'save') saved = true
    if (args.action === 'translate') return { value: 'Bản dịch thử nghiệm', ms: 123 }
    return { profiles: saved ? [p] : [], selected: args.action === 'save' ? p.id : null }
  })
  const app = render(<App />)
  fireEvent.click(button('settings'))
  await waitFor(() => expect(call).toHaveBeenCalledWith('chat_request', { action: 'list' }))
  await waitFor(() => expect(button('chatAdd')).toBeEnabled())
  fireEvent.click(button('chatAdd'))
  field('chatName', config.name)
  field('chatBase', config.base)
  field('chatModel', config.model)
  fireEvent.click(button('chatSave'))
  await screen.findByText(t('vi', 'chatCopy'))
  expect(call).toHaveBeenCalledWith('chat_request', { action: 'save', config })
  expect(storage.settings().customId).toBeUndefined()
  fireEvent.click(button('chatCopy'))
  expect(screen.getByLabelText(t('vi', 'chatName'))).toHaveValue('')
  expect(screen.getByLabelText(t('vi', 'chatModel'))).toHaveValue(config.model)
  fireEvent.click(screen.getByRole('button', { name: /Home/ }))
  fireEvent.click(button('chooseDefault'))
  expect(storage.settings().customId).toBe(p.id)
  expect(storage.settings().providerMode).toBe('mock')
  expect(localStorage.getItem('qt.settings')).not.toContain(config.base)
  app.unmount()
  render(<App />)
  await screen.findByText('Home')
  field('source', 'Hello!')
  fireEvent.click(button('translateNow'))
  expect(await screen.findByText('Bản dịch thử nghiệm')).toBeVisible()
  expect(screen.queryByText(t('vi', 'lastSuccess'))).toBeNull()
  expect(screen.getByRole('heading', { name: t('vi', 'translateTitle') })).toBeVisible()
  expect(screen.queryByText(config.model)).toBeNull()
  expect(document.body.textContent).not.toContain(config.base)
  expect(screen.getByTitle(t('vi', 'switchService'))).toHaveTextContent(config.name)
  expect(screen.queryByText(t('vi', 'sourceUnsure'))).toBeNull()
  expect(screen.queryByText(t('vi', 'sourceChoose'))).toBeNull()
  expect(document.querySelector('.detected-pill')).toBeNull()
  const sent = call.mock.calls.filter(([, a]) => a && 'action' in a && a.action === 'translate')
  expect(sent).toHaveLength(1)
  expect(sent[0][1]).toMatchObject({
    target: { id: p.id, revision: p.revision },
    payload: { sourceContent: 'Hello!', sourceLanguage: 'auto' },
  })
  expect(JSON.stringify(sent)).not.toContain(config.base)
  fireEvent.click(button('settings'))
  fireEvent.click(screen.getByRole('button', { name: /Managed Proxy/ }))
  fireEvent.click(button('chooseDefault'))
  expect(storage.settings().customId).toBeUndefined()
})
it('blocks missing profiles, missing transport and direct images without calling the legacy provider', async () => {
  const resolve = vi.fn()
  const engine = new TranslationOrchestrator(resolve)
  const context = {
    settings: { ...defaultSettings, customId: p.id },
    style: builtInStyles[0],
    glossary: [],
  }
  await engine.translateText(context, 'Hello!')
  expect(engine.getSnapshot().problem).toBe('chatChanged')
  await engine.translateText({ ...context, profile: p }, 'Hello!')
  expect(engine.getSnapshot().problem).toBe('chatChanged')
  await engine.translateImage(context, new Blob())
  expect(engine.getSnapshot().problem).toBe('unsupported')
  expect(resolve).not.toHaveBeenCalled()
})
it('uses only the saved target and sample flag, cancels by id and discards late responses', async () => {
  let finish!: (v: unknown) => void
  call.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = r
      }),
  )
  const abort = new AbortController()
  const result = requestChat(p, abort.signal, { action: 'sample', quality: true })
  abort.abort()
  finish({ ms: 5, value: 'late' })
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  const id = (call.mock.calls[0][1] as { id: string }).id
  expect(call).toHaveBeenNthCalledWith(1, 'chat_request', {
    action: 'sample',
    id,
    target: { id: p.id, revision: p.revision },
    quality: true,
  })
  expect(call).toHaveBeenNthCalledWith(2, 'chat_request', { action: 'cancel', id })
})
it('does not pass raw errors or unverified language detection through to the editor', async () => {
  const input = {
    ...defaultSettings,
    inputType: 'text' as const,
    mode: 'fast' as const,
    sourceLanguage: 'auto',
    sourceContent: 'Hello!',
    style: builtInStyles[0],
    glossary: [],
  }
  call.mockRejectedValueOnce('private body').mockResolvedValueOnce({ value: 'Chào', ms: 1 })
  await expect(translateChat(p, input, new AbortController().signal)).rejects.toMatchObject({
    code: 'chatStore',
  })
  await expect(translateChat(p, input, new AbortController().signal)).resolves.toMatchObject({
    detectedSourceLanguage: 'auto',
  })
})

it('allows a model list before choosing a model', async () => {
  const draft = { ...p, config: { ...config, model: '' } }
  call.mockImplementation(async (_, args) => {
    if (args && 'action' in args && args.action === 'models')
      return { value: [config.model], ms: 12 }
    return { profiles: [draft], selected: null }
  })
  render(<App />)
  fireEvent.click(button('settings'))
  fireEvent.click(await screen.findByRole('button', { name: /Home/ }))
  expect(button('chatSample')).toBeDisabled()
  fireEvent.click(button('chatTest'))
  await screen.findByLabelText(t('vi', 'chatList'))
  field('chatList', config.model)
  expect(screen.getByLabelText(t('vi', 'chatModel'))).toHaveValue(config.model)
  expect(button('chatSave')).toBeEnabled()
})

it('rejects a mismatched native receipt without breaking the built-in editor', async () => {
  call.mockResolvedValue({ kind: 'checked' })
  await expect(editChat({ action: 'list' })).rejects.toMatchObject({ code: 'chatStore' })
  render(<App />)
  fireEvent.click(button('settings'))
  expect(await screen.findByText(t('vi', 'chatStore'))).toBeVisible()
  expect(button('chatReload')).toBeEnabled()
})
it('does not send a paid sample if confirmation is declined', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  call.mockResolvedValue({ profiles: [p], selected: null })
  render(<App />)
  fireEvent.click(button('settings'))
  fireEvent.click(await screen.findByRole('button', { name: /Home/ }))
  fireEvent.click(button('chatSample'))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(config.base))
  expect(call).toHaveBeenCalledTimes(1)
  confirm.mockRestore()
})

it('keeps the draft on failure and sends it once to the second profile only after explicit confirmation', async () => {
  const b = {
    ...p,
    id: 'd'.repeat(32),
    config: { ...config, name: 'Office', base: 'https://office.example.org/v1' },
  }
  storage.saveSettings({ ...defaultSettings, locale: 'vi', customId: p.id })
  const sent: string[] = []
  call.mockImplementation(async (_, a) => {
    if (a && 'action' in a && a.action === 'translate') {
      const id = (a.target as typeof p).id
      sent.push(id)
      if (id === p.id) throw 'chatTimeout'
      return { value: 'Second result', ms: 2 }
    }
    return { profiles: [p, b], selected: null }
  })
  render(<App />)
  await screen.findByText('Home')
  field('source', 'Keep this draft')
  fireEvent.click(button('translateNow'))
  fireEvent.click(await screen.findByRole('button', { name: t('vi', 'switchRetry') }))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(screen.getByRole('button', { name: /Office/ }))
  expect(screen.getByLabelText(t('vi', 'source'))).toHaveValue('Keep this draft')
  expect(storage.settings().customId).toBe(p.id)
  expect(sent).toEqual([p.id])
  fireEvent.click(screen.getByRole('button', { name: /Office/ }))
  expect(await screen.findByText('Second result')).toBeVisible()
  expect(sent).toEqual([p.id, b.id])
  expect(storage.settings().customId).toBe(p.id)
  confirm.mockRestore()
  fireEvent.click(screen.getByTitle(t('vi', 'switchService')))
  fireEvent.click(screen.getByRole('button', { name: /Office/ }))
  expect(storage.settings().customId).toBe(b.id)
  expect(sent).toEqual([p.id, b.id])
})

it('offers a one-time switch after cancellation without a failure alert or a late overwrite', async () => {
  const other = {
    ...p,
    id: 'c'.repeat(32),
    revision: 'e'.repeat(32) + '-1',
    config: { ...config, name: 'Office' },
  }
  storage.saveSettings({ ...defaultSettings, customId: p.id })
  const ids: string[] = []
  let finish!: (value: unknown) => void
  call.mockImplementation(async (_, args) => {
    if (!args || !('action' in args) || args.action !== 'translate')
      return { profiles: [p, other], selected: null }
    ids.push((args.target as typeof p).id)
    if (ids.length === 1)
      return new Promise((resolve) => {
        finish = resolve
      })
    return { value: 'Recovered', ms: 2 }
  })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<App />)
  await screen.findByText('Home')
  field('source', 'Keep my draft')
  fireEvent.click(button('translateNow'))
  await waitFor(() => expect(ids).toEqual([p.id]))
  fireEvent.click(button('cancel'))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByLabelText(t('vi', 'source'))).toHaveValue('Keep my draft')
  fireEvent.click(button('switchRetry'))
  expect(screen.getByRole('button', { name: /Home.*example/ })).toBeDisabled()
  expect(ids).toEqual([p.id])
  fireEvent.click(screen.getByRole('button', { name: /Office/ }))
  expect(await screen.findByText('Recovered')).toBeVisible()
  await act(async () => finish({ value: 'Too late', ms: 20 }))
  expect(screen.queryByText('Too late')).toBeNull()
  expect(screen.getByText('Recovered')).toBeVisible()
  expect(confirm).toHaveBeenCalledOnce()
  expect(ids).toEqual([p.id, other.id])
  expect(storage.settings().customId).toBe(p.id)
})

it('identifies the service that actually failed on a one-off retry and clearly labels the return to default', async () => {
  const other = {
    ...p,
    id: 'e'.repeat(32),
    revision: 'f'.repeat(32) + '-1',
    config: { ...config, name: 'Office' },
  }
  storage.saveSettings({ ...defaultSettings, locale: 'vi', customId: p.id })
  const ids: string[] = []
  call.mockImplementation(async (_, args) => {
    if (!args || !('action' in args) || args.action !== 'translate')
      return { profiles: [p, other], selected: null }
    ids.push((args.target as typeof p).id)
    return ids.length < 3
      ? { failure: 'chatRate', status: 429, retryAfter: 40, ms: 5 }
      : { value: 'Recovered', ms: 3 }
  })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<App />)
  await screen.findByText('Home')
  field('source', 'Keep this draft')
  fireEvent.click(button('translateNow'))
  fireEvent.click(await screen.findByRole('button', { name: t('vi', 'switchRetry') }))
  fireEvent.click(screen.getByRole('button', { name: /Office/ }))
  const back = await screen.findByRole('button', { name: t('vi', 'retryDefault') })
  expect(screen.getByRole('timer')).toBeVisible()
  fireEvent.click(button('switchRetry'))
  expect(screen.getByRole('button', { name: /Office/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Home.*example/ })).toBeEnabled()
  fireEvent.click(button('cancel'))
  expect(ids).toEqual([p.id, other.id])
  fireEvent.click(back)
  expect(await screen.findByText('Recovered')).toBeVisible()
  expect(screen.queryByRole('timer')).toBeNull()
  expect(ids).toEqual([p.id, other.id, p.id])
  expect(storage.settings().customId).toBe(p.id)
})

it('fills a loopback address without auto-saving, selecting, or contacting the server', async () => {
  call.mockResolvedValue({ profiles: [], selected: null })
  render(<App />)
  fireEvent.click(button('settings'))
  await waitFor(() => expect(call).toHaveBeenCalledWith('chat_request', { action: 'list' }))
  fireEvent.click(button('chatAdd'))
  fireEvent.click(screen.getByRole('button', { name: '127.0.0.1:1234' }))
  expect(screen.getByLabelText(t('vi', 'chatBase'))).toHaveValue('http://127.0.0.1:1234/v1')
  expect(call).toHaveBeenCalledOnce()
  expect(storage.settings().customId).toBeUndefined()
})
it('reports throttling, never retries automatically and clears the session record', async () => {
  call.mockImplementation(async (_, a) =>
    a && 'action' in a && a.action === 'models'
      ? { failure: 'chatRate', ms: 86, status: 429, retryAfter: 12, attempted: true }
      : { profiles: [p], selected: null },
  )
  render(<App />)
  fireEvent.click(button('settings'))
  fireEvent.click(await screen.findByRole('button', { name: /Home/ }))
  fireEvent.click(button('chatTest'))
  fireEvent.click(await screen.findByText(t('vi', 'chatDiag')))
  expect(screen.getByText('HTTP 429')).toBeVisible()
  expect(screen.getByText(t('vi', 'waitBeforeRetry', { count: 12 }))).toBeVisible()
  fireEvent.click(button('diagClear'))
  expect(screen.queryByText('HTTP 429')).toBeNull()
  expect(call).toHaveBeenCalledTimes(2)
})

it('recovers after a vault read failure and lets the keyboard open a connection without sending data', async () => {
  const user = userEvent.setup()
  storage.saveSettings({ ...defaultSettings, customId: p.id, locale: 'en' })
  call.mockRejectedValueOnce('chatVault').mockResolvedValue({ profiles: [p], selected: null })
  render(<App />)
  await user.click(screen.getByRole('button', { name: t('en', 'settings') }))
  expect(await screen.findByText(t('en', 'chatVault'))).toBeVisible()
  const reload = screen.getByRole('button', { name: t('en', 'chatReload') })
  reload.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByDisplayValue(config.base)).toBeVisible()
  expect(screen.queryByText(t('en', 'chatVault'))).toBeNull()
  const add = screen.getByRole('button', { name: t('en', 'chatAdd') })
  add.focus()
  await user.keyboard('{Enter}')
  const preset = screen.getByRole('button', { name: '127.0.0.1:11434' })
  preset.focus()
  await user.keyboard(' ')
  expect(screen.getByLabelText(t('en', 'chatBase'))).toHaveValue('http://127.0.0.1:11434/v1')
  expect(call).toHaveBeenCalledTimes(2)
  expect(storage.settings().customId).toBe(p.id)
})

it('shows progress only in the translation pane and leaves the provider switch accessible', async () => {
  storage.saveSettings({ ...defaultSettings, customId: p.id, locale: 'vi' })
  call.mockImplementation(async (_, args) =>
    args && 'action' in args && args.action === 'translate'
      ? new Promise(() => {})
      : { profiles: [p], selected: null },
  )
  render(<App />)
  await screen.findByText(config.name)
  field('source', 'hello')
  fireEvent.click(button('translateNow'))
  await screen.findByRole('button', { name: t('vi', 'cancel') })
  expect(screen.getAllByText(t('vi', 'translating'))).toHaveLength(1)
  expect(screen.getByText(t('vi', 'translating')).closest('.result-pane')).not.toBeNull()
  expect(screen.getByTitle(t('vi', 'switchService'))).toBeEnabled()
  expect(document.body.textContent).not.toContain(config.base)
  expect(screen.queryByText(config.model)).toBeNull()
  fireEvent.click(button('cancel'))
  expect(screen.queryByText(t('vi', 'translating'))).toBeNull()
})
