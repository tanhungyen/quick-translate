import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QuickView } from './QuickView'
import * as chat from './infrastructure/chat'
import { decodeChat } from './application/chatDiagnostics'
import { storage } from './storage'
import { defaultSettings } from './data'
import { t } from './i18n'
import { TranslationError } from './domain/translation'
import { MockTranslationProvider } from './provider'
import { quickRequest, listenClipboard, readDesktop } from './infrastructure/desktop'

vi.mock('./infrastructure/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./infrastructure/desktop')>()),
  quickRequest: vi.fn(),
  listenClipboard: vi.fn(),
}))

const source = () => screen.getByRole('textbox', { name: 'Văn bản gốc' })
const result = () => screen.getByRole('textbox', { name: 'Bản dịch' })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
let tray: () => void
let clipboard: () => Promise<string>
beforeEach(() => {
  localStorage.clear()
  clipboard = async () => 'hello'
  vi.mocked(quickRequest)
    .mockReset()
    .mockImplementation(async (request) =>
      request.action === 'clipboard' ? clipboard() : undefined,
    )
  vi.mocked(listenClipboard)
    .mockReset()
    .mockImplementation(async (callback) => {
      tray = callback
      return () => undefined
    })
})

describe('Quick translation', () => {
  it('opens without reading clipboard or sending text and handles one explicit tray request after ready', async () => {
    const send = vi.spyOn(MockTranslationProvider.prototype, 'translateText')
    render(
      <StrictMode>
        <QuickView />
      </StrictMode>,
    )
    await waitFor(() => expect(quickRequest).toHaveBeenCalledExactlyOnceWith({ action: 'ready' }))
    expect(send).not.toHaveBeenCalled()
    expect(source()).toHaveValue('')
    await act(async () => tray())
    await waitFor(() => expect(result()).toHaveValue('xin chào'))
    expect(send).toHaveBeenCalledTimes(1)
    expect(quickRequest).toHaveBeenCalledTimes(2)
    expect(localStorage.length).toBe(0)
    click('Mở trong cửa sổ chính')
    expect(quickRequest).toHaveBeenLastCalledWith({
      action: 'openMain',
      draft: {
        source: 'hello',
        origin: 'mock',
        targetLanguage: 'vi',
        result: expect.objectContaining({ translation: 'xin chào' }),
      },
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(quickRequest).toHaveBeenLastCalledWith({ action: 'close' })
  })
  it('keeps choices local, retries on request and copies the requested translation', async () => {
    const send = vi
      .spyOn(MockTranslationProvider.prototype, 'translateText')
      .mockRejectedValueOnce(new TranslationError('unavailable'))
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<QuickView />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Ngôn ngữ đích' }), {
      target: { value: 'ko' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Văn phong' }), {
      target: { value: 'formal' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Chế độ dịch' }), {
      target: { value: 'quality' },
    })
    fireEvent.change(source(), { target: { value: 'hello' } })
    expect(send).not.toHaveBeenCalled()
    click('Dịch ngay')
    await screen.findByRole('alert')
    expect(send).toHaveBeenCalledTimes(1)
    click('Thử lại')
    await waitFor(() => expect(result()).toHaveValue('[KO] hello'))
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mode: 'quality',
        targetLanguage: 'ko',
        style: expect.objectContaining({ id: 'formal' }),
      }),
      expect.any(AbortSignal),
    )
    click('Sao chép bản dịch')
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('[KO] hello'))
    expect(localStorage.length).toBe(0)
  })
  it('rejects oversized clipboard input without discarding the draft, and ignores a late read after cancellation', async () => {
    const send = vi.spyOn(MockTranslationProvider.prototype, 'translateText')
    render(<QuickView />)
    fireEvent.change(source(), { target: { value: 'draft' } })
    clipboard = async () => 'a'.repeat(10001)
    click('Dịch clipboard')
    expect(await screen.findByRole('alert')).toHaveTextContent('10.000')
    expect(source()).toHaveValue('draft')
    let resolve!: (text: string) => void
    clipboard = () =>
      new Promise((done) => {
        resolve = done
      })
    click('Dịch clipboard')
    click('Hủy')
    await act(async () => resolve('hello'))
    expect(source()).toHaveValue('draft')
    expect(send).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: t('vi', 'switchRetry') })).toBeNull()
  })
  it('syncs privacy, cancels unfinished work on profile change and saves just the pin preference', async () => {
    const send = vi
      .spyOn(MockTranslationProvider.prototype, 'translateText')
      .mockImplementation(() => new Promise(() => {}))
    render(<QuickView />)
    click('Luôn nổi')
    await waitFor(() => expect(readDesktop().quickAlwaysOnTop).toBe(true))
    expect(quickRequest).toHaveBeenCalledWith({ action: 'alwaysOnTop', enabled: true })
    click('Dịch clipboard')
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    storage.saveSettings({ ...defaultSettings, privateMode: true })
    fireEvent(
      window,
      new StorageEvent('storage', { storageArea: localStorage, key: 'qt.settings' }),
    )
    expect(screen.getByRole('img', { name: 'Chế độ riêng tư' })).toBeInTheDocument()
    expect(send.mock.calls[0][1]?.aborted).toBe(true)
    expect(storage.history()).toEqual([])
  })
})

it('synchronizes custom profiles, cancels the old request and transfers the correct origin', async () => {
  const a = {
    id: 'a'.repeat(32),
    revision: 'c'.repeat(32) + '-0',
    configured: false,
    config: { name: 'First', base: 'https://example.org', quality: '', model: 'm' },
  }
  const b = { ...a, id: 'b'.repeat(32), config: { ...a.config, name: 'Second' } }
  const list = vi.spyOn(chat, 'editChat').mockResolvedValue({ profiles: [a, b], selected: null })
  const answer = {
    requestId: 'abc',
    detectedSourceLanguage: 'auto',
    targetLanguage: 'vi',
    translation: 'new answer',
    warnings: [],
    timing: { totalMs: 1 },
  }
  let finish!: (v: typeof answer) => void
  const send = vi
    .spyOn(chat, 'translateChat')
    .mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r
        }),
    )
    .mockResolvedValue(answer)
  storage.saveSettings({ ...defaultSettings, customId: a.id })
  render(<QuickView />)
  await screen.findByText('First')
  await act(async () => tray())
  await waitFor(() => expect(send).toHaveBeenCalledOnce())
  storage.saveSettings({ ...defaultSettings, customId: b.id })
  act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', { storageArea: localStorage, key: 'qt.settings' }),
    )
  })
  await screen.findByText('Second')
  expect(send.mock.calls[0][2].aborted).toBe(true)
  expect(source()).toHaveValue('hello')
  expect(send).toHaveBeenCalledOnce()
  fireEvent.keyDown(source(), { key: 'Enter', ctrlKey: true })
  await waitFor(() => expect(result()).toHaveValue('new answer'))
  await act(async () => finish({ ...answer, translation: 'late' }))
  expect(result()).toHaveValue('new answer')
  click('Mở trong cửa sổ chính')
  expect(quickRequest).toHaveBeenLastCalledWith({
    action: 'openMain',
    draft: expect.objectContaining({ origin: b.id, profileName: 'Second', result: answer }),
  })
  list.mockRestore()
  send.mockRestore()
})

it('shows the current quick request failure and drops the diagnostic after editing', async () => {
  const p = {
    id: 'd'.repeat(32),
    revision: 'e'.repeat(32) + '-0',
    configured: false,
    config: { name: 'Quick sample', base: 'https://example.org', quality: '', model: 'm' },
  }
  const list = vi.spyOn(chat, 'editChat').mockResolvedValue({ profiles: [p], selected: null })
  const send = vi.spyOn(chat, 'translateChat').mockImplementation(async () => {
    decodeChat(
      { failure: 'chatGateway', ms: 500, status: 504, attempted: true },
      p.revision,
      'f'.repeat(32),
      'translate',
    )
    throw Error()
  })
  storage.saveSettings({ ...defaultSettings, customId: p.id })
  render(<QuickView />)
  await screen.findByText('Quick sample')
  await act(async () => tray())
  expect(await screen.findByText('HTTP 504')).toBeVisible()
  fireEvent.change(source(), { target: { value: 'new draft' } })
  expect(screen.queryByText('HTTP 504')).toBeNull()
  expect(send).toHaveBeenCalledOnce()
  list.mockRestore()
  send.mockRestore()
})

it('retries the Quick draft with a confirmed service without rereading the clipboard or changing the default', async () => {
  const a = {
    id: 'a'.repeat(32),
    revision: 'e'.repeat(32) + '-0',
    configured: false,
    config: { name: 'First', base: 'https://example.org', quality: '', model: 'm' },
  }
  const b = {
    ...a,
    id: 'b'.repeat(32),
    revision: 'f'.repeat(32) + '-0',
    config: { ...a.config, name: 'Other' },
  }
  vi.spyOn(chat, 'editChat').mockResolvedValue({ profiles: [a, b], selected: null })
  const send = vi
    .spyOn(chat, 'translateChat')
    .mockRejectedValueOnce(new TranslationError('chatRate', Date.now() + 17000))
    .mockResolvedValue({
      requestId: 'abc',
      detectedSourceLanguage: 'auto',
      targetLanguage: 'vi',
      translation: 'Other result',
      warnings: [],
      timing: { totalMs: 5 },
    })
  storage.saveSettings({ ...defaultSettings, customId: a.id })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  render(<QuickView />)
  await screen.findByText('First')
  await act(async () => tray())
  expect(await screen.findByRole('timer')).toBeVisible()
  click(t('vi', 'switchRetry'))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(quickRequest).not.toHaveBeenCalledWith({ action: 'close' })
  await act(async () => tray())
  fireEvent.click(screen.getByRole('button', { name: /Other/ }))
  expect(send).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: /Other/ }))
  await waitFor(() => expect(result()).toHaveValue('Other result'))
  expect(send).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenLastCalledWith(
    b,
    expect.objectContaining({ sourceContent: 'hello' }),
    expect.any(AbortSignal),
  )
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(screen.getByText(t('vi', 'onceResult') + ' Other')).toBeVisible()
  expect(storage.settings().customId).toBe(a.id)
  expect(vi.mocked(quickRequest).mock.calls.filter(([v]) => v.action === 'clipboard')).toHaveLength(
    1,
  )
  click('Mở trong cửa sổ chính')
  expect(quickRequest).toHaveBeenLastCalledWith({
    action: 'openMain',
    draft: expect.objectContaining({ origin: b.id, profileName: 'Other' }),
  })
})

it('loads alternatives after cancelling a built-in translation and reuses the Quick draft once', async () => {
  const other = {
    id: 'b'.repeat(32),
    revision: 'c'.repeat(32) + '-0',
    configured: false,
    config: { name: 'Other', base: 'https://example.org', quality: '', model: 'm' },
  }
  vi.spyOn(chat, 'chatSupported').mockReturnValue(true)
  const list = vi.spyOn(chat, 'editChat').mockResolvedValue({ profiles: [other], selected: null })
  const answer = {
    requestId: 'abc',
    detectedSourceLanguage: 'en',
    targetLanguage: 'vi',
    translation: 'New result',
    warnings: [],
    timing: { totalMs: 5 },
  }
  let finish!: (v: typeof answer) => void
  const first = vi.spyOn(MockTranslationProvider.prototype, 'translateText').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const send = vi.spyOn(chat, 'translateChat').mockResolvedValue(answer)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<QuickView />)
  await act(async () => tray())
  await waitFor(() => expect(first).toHaveBeenCalledOnce())
  expect(list).not.toHaveBeenCalled()
  click('Hủy')
  expect(first.mock.calls[0][1]?.aborted).toBe(true)
  expect(screen.queryByRole('alert')).toBeNull()
  click(t('vi', 'switchRetry'))
  fireEvent.click(await screen.findByRole('button', { name: /Other/ }))
  await waitFor(() => expect(result()).toHaveValue('New result'))
  await act(async () => finish({ ...answer, translation: 'Late result' }))
  expect(result()).toHaveValue('New result')
  expect(send).toHaveBeenCalledExactlyOnceWith(
    other,
    expect.objectContaining({ sourceContent: 'hello' }),
    expect.any(AbortSignal),
  )
  expect(confirm).toHaveBeenCalledOnce()
  expect(vi.mocked(quickRequest).mock.calls.filter(([v]) => v.action === 'clipboard')).toHaveLength(
    1,
  )
  expect(storage.settings().customId).toBeUndefined()
  expect(storage.settings().providerMode).toBe('mock')
})

it('revalidates a one-off profile before sending the Quick draft', async () => {
  const a = {
    id: 'a'.repeat(32),
    revision: 'e'.repeat(32) + '-0',
    configured: false,
    config: { name: 'First', base: 'https://example.org', quality: '', model: 'm' },
  }
  const b = {
    ...a,
    id: 'b'.repeat(32),
    revision: 'f'.repeat(32) + '-0',
    config: { ...a.config, name: 'Other' },
  }
  const list = vi.spyOn(chat, 'editChat').mockResolvedValue({ profiles: [a, b], selected: null })
  const send = vi
    .spyOn(chat, 'translateChat')
    .mockRejectedValue(new TranslationError('chatTimeout'))
  storage.saveSettings({ ...defaultSettings, customId: a.id })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<QuickView />)
  await screen.findByText('First')
  await act(async () => tray())
  click(t('vi', 'switchRetry'))
  list.mockResolvedValue({
    profiles: [a, { ...b, revision: 'f'.repeat(32) + '-1' }],
    selected: null,
  })
  fireEvent.click(screen.getByRole('button', { name: /Other/ }))
  expect(await screen.findByText(t('vi', 'chatChanged'))).toBeVisible()
  expect(source()).toHaveValue('hello')
  expect(send).toHaveBeenCalledOnce()
})
