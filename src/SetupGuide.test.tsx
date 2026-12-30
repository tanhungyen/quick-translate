import { StrictMode } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import App from './App'
import { builtInStyles, defaultSettings, languages } from './data'
import { t, type CopyKey } from './i18n'
import { storage } from './storage'
import type { Locale } from './types'

const button = (key: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('button', { name: t(locale, key) })
const radio = (key: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('radio', { name: t(locale, key) })
const select = (key: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('combobox', { name: t(locale, key) })
const stored = { configured: true, masked: '•••• v9_2', outcome: 'checked' }
const missing = { configured: false, masked: null, outcome: 'checked' }
const proxy = (configured = true, requiresAuth = false) =>
  Response.json({ service: 'quick-translate-proxy', ok: true, configured, requiresAuth })
const preferences = () => localStorage.getItem('qt.settings')
function start() {
  const user = userEvent.setup()
  const { unmount } = render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  return { user, unmount }
}
function desktop() {
  const invoke = vi
    .fn<(cmd: string, body: { action: string; id?: string; locale?: Locale }) => Promise<unknown>>()
    .mockImplementation(async (cmd, { id }) =>
      cmd === 'gemini_key' ? stored : { kind: 'checked', requestId: id, model: 'gemini-3.6-flash' },
    )
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const requests = () =>
    invoke.mock.calls.filter(([cmd]) => cmd === 'gemini_request').map(([, body]) => body)
  return { invoke, requests }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new Error('offline')))
})

describe('first run and reopening setup', () => {
  it('keeps an interrupted setup pending and remembers only an explicit offline choice', async () => {
    const { invoke } = desktop()
    const { user, unmount } = start()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(radio('viName')).toBeChecked()
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.tab()
    await user.keyboard('{ArrowRight}')
    expect(radio('enName', 'en')).toBeChecked()
    expect(document.documentElement.lang).toBe('en')
    await user.click(button('setupNext', 'en'))
    expect(radio('mockProvider', 'en')).toBeChecked()
    await user.click(radio('proxyProvider', 'en'))
    expect(preferences()).toBeNull()
    unmount()
    const second = start()
    expect(radio('viName')).toBeChecked()
    await second.user.click(radio('enName'))
    await second.user.click(button('setupSkip', 'en'))
    expect(screen.getByRole('textbox')).toHaveFocus()
    expect(storage.settings()).toEqual({ ...defaultSettings, locale: 'en' })
    await second.user.type(screen.getByRole('textbox'), 'hello')
    await second.user.click(button('translateNow', 'en'))
    expect(await screen.findByText('xin chào')).toBeVisible()
    expect(screen.getByText(t('en', 'mockResult'))).toBeVisible()
    second.unmount()
    start()
    expect(screen.getByRole('textbox')).toHaveValue('')
    expect(Object.keys(localStorage)).toEqual(['qt.settings'])
    expect(invoke).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('previews locale and defaults, keeps them on Back and commits them together on Finish', async () => {
    const { user, unmount } = start()
    await user.click(radio('enName'))
    await user.click(button('setupNext', 'en'))
    await user.click(button('setupNext', 'en'))
    const target = select('targetLanguage', 'en')
    const styles = select('style', 'en')
    expect(within(target).getAllByRole('option')).toHaveLength(languages.length - 1)
    expect(within(target).queryByRole('option', { name: t('en', 'autoDetect') })).toBeNull()
    expect(within(styles).getAllByRole('option')).toHaveLength(13)
    expect(within(styles).getByRole('option', { name: 'Technical' })).toHaveValue('technical')
    await user.selectOptions(target, 'ko')
    await user.selectOptions(styles, 'technical')
    await user.click(button('setupBack', 'en'))
    await user.click(button('setupNext', 'en'))
    expect(select('style', 'en')).toHaveValue('technical')
    expect(select('targetLanguage', 'en')).toHaveValue('ko')
    expect(preferences()).toBeNull()
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    await user.click(button('setupDone', 'en'))
    expect(writes).toHaveBeenCalledTimes(1)
    expect(storage.settings()).toMatchObject({
      locale: 'en',
      providerMode: 'mock',
      defaultStyleId: 'technical',
      targetLanguage: 'ko',
      historyEnabled: false,
    })
    unmount()
    start()
    expect(select('targetLanguage', 'en')).toHaveValue('ko')
    expect(select('style', 'en')).toHaveValue('technical')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('preserves old choices, custom styles, glossary, history, source and result when review is dismissed', async () => {
    const settings = {
      ...defaultSettings,
      theme: 'dark',
      privateMode: true,
      historyEnabled: true,
      translationMode: 'quality',
      sourceLanguage: 'en',
      defaultStyleId: 'mine',
    }
    const custom = { ...builtInStyles[0], id: 'mine', isBuiltIn: false, name: 'Custom 42' }
    const styles = JSON.stringify([
      custom,
      { ...builtInStyles[1], isEnabled: false },
      builtInStyles[2],
    ])
    const glossary = JSON.stringify([{ id: 'A', source: 'R1', target: 'R1', note: 'private note' }])
    const history = JSON.stringify(
      [
        {
          id: 'legacy',
          createdAt: '2026-01-01',
          sourceContent: 'legacy draft',
          translation: 'legacy result',
          sourceLanguage: 'en',
          targetLanguage: 'vi',
          timing: { totalMs: 5 },
        },
      ],
      null,
      2,
    )
    localStorage.setItem('qt.settings', JSON.stringify(settings))
    localStorage.setItem('qt.styles', styles)
    localStorage.setItem('qt.glossary', glossary)
    localStorage.setItem('qt.history', history)
    const { user } = start()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(storage.settings()).toEqual({ ...settings, historyEnabled: false })
    await user.type(screen.getByRole('textbox'), 'hello')
    await user.click(button('translateNow'))
    await screen.findByText('xin chào')
    const before = preferences()
    await user.click(button('settings'))
    await user.click(button('setupGuide'))
    expect(screen.queryByRole('button', { name: t('vi', 'setupSkip') })).toBeNull()
    await user.click(radio('enName'))
    await user.click(button('setupNext', 'en'))
    await user.click(radio('proxyProvider', 'en'))
    await user.click(button('setupNext', 'en'))
    expect(select('style', 'en')).toHaveValue('mine')
    expect(screen.getByRole('option', { name: 'Custom 42' })).toBeInTheDocument()
    expect(within(select('style', 'en')).getAllByRole('option')).toHaveLength(3)
    expect(screen.getByText(t('en', 'setupProxyData', { count: 1 }))).toBeVisible()
    expect(document.body.textContent).not.toMatch(/private note|legacy draft|legacy result/)
    await user.selectOptions(select('style', 'en'), 'formal')
    await user.keyboard('{Escape}')
    expect(button('setupGuide')).toHaveFocus()
    expect(document.documentElement.lang).toBe('vi')
    expect(preferences()).toBe(before)
    await user.click(button('translate'))
    expect(screen.getByRole('textbox')).toHaveValue('hello')
    expect(screen.getByText('xin chào')).toBeVisible()
    expect(localStorage.getItem('qt.history')).toBe(history)
    expect(localStorage.getItem('qt.glossary')).toBe(glossary)
    expect(localStorage.getItem('qt.styles')).toBe(styles)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('changes only setup fields and invalidates the previous result without losing the editor draft', async () => {
    const before = {
      ...defaultSettings,
      theme: 'dark' as const,
      privateMode: true,
      sourceLanguage: 'en',
      translationMode: 'quality' as const,
    }
    storage.saveSettings(before)
    const { user } = start()
    await user.type(screen.getByRole('textbox'), 'hello')
    await user.click(button('translateNow'))
    await screen.findByText('xin chào')
    await user.click(button('settings'))
    await user.click(button('setupGuide'))
    await user.click(button('setupNext'))
    await user.click(radio('proxyProvider'))
    await user.click(button('setupNext'))
    await user.selectOptions(select('targetLanguage'), 'ja')
    await user.click(button('setupDone'))
    expect(storage.settings()).toEqual({
      ...before,
      targetLanguage: 'ja',
      providerMode: 'managed-proxy',
    })
    expect(screen.getByRole('textbox')).toHaveValue('hello')
    expect(screen.queryByText('xin chào')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not trap the user or claim persistence when storage refuses the first save', async () => {
    const { user, unmount } = start()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    await user.click(button('setupSkip'))
    expect(screen.getByRole('alert')).toHaveTextContent(t('vi', 'setupStorageError'))
    expect(screen.getByRole('textbox')).toBeVisible()
    expect(preferences()).toBeNull()
    unmount()
    start()
    expect(radio('viName')).toBeChecked()
  })

  it('abandons a stale guide after a settings change in another window without writing back', async () => {
    const { user } = start()
    await user.click(button('setupNext'))
    await user.click(radio('proxyProvider'))
    vi.mocked(fetch).mockReturnValueOnce(new Promise(() => {}))
    await user.click(button('geminiTest'))
    const other = { ...defaultSettings, locale: 'en', targetLanguage: 'fr' }
    localStorage.setItem('qt.settings', JSON.stringify(other))
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'qt.settings', storageArea: localStorage }),
      )
    })
    expect(select('targetLanguage', 'en')).toHaveValue('fr')
    expect(screen.getByRole('status')).toHaveTextContent(t('en', 'setupSynced'))
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(writes).not.toHaveBeenCalled()
  })

  it('shows only the selected instructions and glossary pairs on demand, never notes, drafts or other style details', async () => {
    const custom = {
      ...builtInStyles[0],
      id: 'mine',
      isBuiltIn: false,
      name: 'Custom',
      instructions: 'Keep R1 and R2.',
      preserveFormatting: false,
    }
    const terms = [
      { id: 'local-id', source: 'wire', target: 'dây', note: 'private note' },
      { id: 'term', source: '<i>x</i>', target: 'R2' },
    ]
    storage.saveSettings({ ...defaultSettings, defaultStyleId: 'mine' })
    storage.saveGlossary(terms)
    storage.saveStyles([custom, builtInStyles[2]])
    const { user } = start()
    await user.type(screen.getByRole('textbox'), 'local draft')
    await user.click(button('settings'))
    await user.click(button('setupGuide'))
    await user.click(button('setupNext'))
    await user.click(radio('proxyProvider'))
    await user.click(button('setupNext'))
    expect(screen.queryByText(custom.instructions)).toBeNull()
    await user.click(button('setupInspect'))
    const list = screen.getByRole('region', { name: t('vi', 'setupIncluded') })
    expect(list).toHaveTextContent(custom.instructions)
    expect(list).toHaveTextContent('wire → dây')
    expect(list).toHaveTextContent('<i>x</i> → R2')
    expect(list.querySelector('i')).toBeNull()
    expect(list).toHaveTextContent(t('vi', 'setupFreeFormat'))
    expect(document.body.textContent).not.toMatch(/local-id|local draft|private note/)
    await user.selectOptions(select('style'), 'formal')
    expect(list).toHaveTextContent(builtInStyles[2].instructions)
    expect(list).not.toHaveTextContent(custom.instructions)
    await user.click(button('setupHide'))
    expect(screen.getByText(t('vi', 'setupProxyData', { count: 2 }))).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
    expect(storage.glossary()).toEqual(terms)
    expect(storage.settings().providerMode).toBe('mock')
  })

  it('keeps setup usable with a malformed legacy list without rewriting the original', async () => {
    localStorage.setItem('qt.styles', '{"other":true}')
    localStorage.setItem('qt.glossary', '[null]')
    const { user } = start()
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    await user.click(button('settings'))
    await user.click(button('setupGuide'))
    await user.click(button('setupNext'))
    await user.click(button('setupNext'))
    expect(select('style')).toHaveValue('neutral')
    expect(screen.getByRole('option', { name: 'Tiếng Hàn (한국어)' })).toHaveValue('ko')
    expect(screen.queryByRole('button', { name: t('vi', 'setupInspect') })).toBeNull()
    await user.click(button('setupDone'))
    expect(localStorage.getItem('qt.styles')).toBe('{"other":true}')
    expect(localStorage.getItem('qt.glossary')).toBe('[null]')
  })
})

describe('setup checks only on explicit request', () => {
  it('offers a local alternative without a web key field when Windows is unavailable', async () => {
    const { user } = start()
    await user.click(button('setupNext'))
    await user.click(radio('byokProvider'))
    expect(screen.getByText(t('vi', 'keyWindowsOnly'))).toBeVisible()
    expect(button('setupNext')).toBeDisabled()
    expect(document.querySelector('input:not([type=radio]),textarea')).toBeNull()
    await user.click(radio('mockProvider'))
    await user.click(button('setupNext'))
    await user.click(button('setupDone'))
    expect(storage.settings().providerMode).toBe('mock')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the selected Windows language, tests metadata only and leaves the editor empty', async () => {
    const { invoke, requests } = desktop()
    invoke
      .mockResolvedValueOnce(missing)
      .mockResolvedValueOnce({ ...missing, outcome: 'cancelled' })
      .mockResolvedValueOnce({ ...stored, outcome: 'saved' })
    const { user } = start()
    await user.click(radio('enName'))
    await user.click(button('setupNext', 'en'))
    expect(invoke).not.toHaveBeenCalled()
    await user.click(radio('byokProvider', 'en'))
    await screen.findByText(t('en', 'keyMissing'))
    expect(button('setupNext', 'en')).toBeDisabled()
    await user.click(button('keySave', 'en'))
    await screen.findByText(t('en', 'keyCancelled'))
    expect(button('setupNext', 'en')).toBeDisabled()
    await user.click(button('keySave', 'en'))
    await screen.findByText(stored.masked)
    expect(invoke.mock.calls).toEqual(
      ['status', 'save', 'save'].map((action) => [
        'gemini_key',
        { action, locale: 'en' },
        undefined,
      ]),
    )
    expect(screen.queryByRole('button', { name: t('en', 'keyDelete') })).toBeNull()
    expect(screen.getByText(t('en', 'geminiCheckHint'))).toBeVisible()
    expect(requests()).toHaveLength(0)
    await user.click(button('geminiTest', 'en'))
    await screen.findByText(t('en', 'geminiConnected'))
    await user.click(button('setupNext', 'en'))
    expect(screen.getByText(t('en', 'setupGoogleData', { count: 2 }))).toBeVisible()
    expect(screen.getByText(t('en', 'setupNoHistory'))).toBeVisible()
    expect(preferences()).toBeNull()
    await user.click(button('setupDone', 'en'))
    await screen.findByRole('heading', { name: t('en', 'translateTitle') })
    expect(screen.getByRole('textbox')).toHaveValue('')
    expect(storage.settings()).toEqual({ ...defaultSettings, locale: 'en', providerMode: 'byok' })
    expect(requests()).toEqual([
      {
        action: 'test',
        route: { mode: 'fast', model: 'gemini-3.6-flash' },
        id: expect.stringMatching(/^[a-f0-9]{32}$/),
      },
    ])
    expect(JSON.stringify(localStorage)).not.toMatch(/••••|v9_2|geminiConnected|configured/)
    expect(sessionStorage.length).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps BYOK selected on vault and network errors and lets the user recover or explicitly select Mock', async () => {
    const { invoke, requests } = desktop()
    invoke
      .mockRejectedValueOnce('readFailed')
      .mockResolvedValueOnce(stored)
      .mockRejectedValueOnce('geminiNetwork')
    const { user } = start()
    await user.click(button('setupNext'))
    await user.click(radio('byokProvider'))
    expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'keyReadFailed'))
    expect(button('setupNext')).toBeDisabled()
    await user.click(button('keyCheck'))
    await screen.findByText(stored.masked)
    await user.click(button('geminiTest'))
    expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'geminiNetwork'))
    expect(radio('byokProvider')).toBeChecked()
    expect(preferences()).toBeNull()
    await user.click(radio('mockProvider'))
    await user.click(button('setupNext'))
    await user.click(button('setupDone'))
    expect(requests()).toHaveLength(1)
    expect(storage.settings().providerMode).toBe('mock')
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['back', 'switch', 'cancel'] as const)(
    'cancels a Gemini test on %s and discards late success',
    async (action) => {
      const { invoke, requests } = desktop()
      const { user } = start()
      await user.click(button('setupNext'))
      await user.click(radio('byokProvider'))
      await screen.findByText(stored.masked)
      let resolve!: (value: unknown) => void
      invoke.mockReturnValueOnce(
        new Promise((r) => {
          resolve = r
        }),
      )
      await user.click(button('geminiTest'))
      await screen.findByText(t('vi', 'geminiChecking'))
      expect(button('setupNext')).toBeDisabled()
      if (action === 'back') await user.click(button('setupBack'))
      else if (action === 'switch') await user.click(radio('mockProvider'))
      else await user.click(button('cancel'))
      const id = requests()[0].id
      expect(requests()).toEqual([
        { action: 'test', id, route: { mode: 'fast', model: 'gemini-3.6-flash' } },
        { action: 'cancel', id },
      ])
      await act(async () => {
        resolve({ kind: 'checked', requestId: id, model: 'gemini-3.6-flash' })
      })
      expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
      expect(preferences()).toBeNull()
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it.each(['setupProxyMissing', 'setupProxyAuth', 'setupProxyOffline', 'invalidResponse'] as const)(
    'reports %s without sending content or changing the provider, and retries explicitly',
    async (error) => {
      const { user } = start()
      if (error === 'setupProxyMissing') vi.mocked(fetch).mockResolvedValueOnce(proxy(false))
      if (error === 'setupProxyAuth') vi.mocked(fetch).mockResolvedValueOnce(proxy(true, true))
      if (error === 'invalidResponse')
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ unexpected: 'detail' }))
      await user.click(button('setupNext'))
      await user.click(radio('proxyProvider'))
      expect(fetch).not.toHaveBeenCalled()
      await user.click(button('geminiTest'))
      expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', error))
      expect(radio('proxyProvider')).toBeChecked()
      expect(fetch).toHaveBeenCalledTimes(1)
      vi.mocked(fetch).mockResolvedValueOnce(proxy())
      await user.click(button('geminiTest'))
      expect(await screen.findByText(t('vi', 'setupProxyReady'))).toBeVisible()
      await user.click(button('setupNext'))
      await user.click(button('setupDone'))
      expect(fetch).toHaveBeenCalledTimes(2)
      for (const [url, init] of vi.mocked(fetch).mock.calls) {
        expect(String(url)).toMatch(/\/health$/)
        expect(init).toMatchObject({
          method: 'GET',
          credentials: 'omit',
          redirect: 'error',
          body: undefined,
        })
      }
      expect(storage.settings().providerMode).toBe('managed-proxy')
      expect(localStorage.getItem('qt.history')).toBeNull()
    },
  )

  it.each(['cancel', 'switch', 'back', 'next'] as const)(
    'aborts a pending proxy check on %s',
    async (action) => {
      let resolve!: (response: Response) => void
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise((r) => {
          resolve = r
        }),
      )
      const { user } = start()
      await user.click(button('setupNext'))
      await user.click(radio('proxyProvider'))
      await user.click(button('geminiTest'))
      await screen.findByText(t('vi', 'setupProxyChecking'))
      if (action === 'cancel') await user.click(button('cancel'))
      if (action === 'switch') await user.click(radio('mockProvider'))
      if (action === 'back') await user.keyboard('{Escape}')
      if (action === 'next') await user.click(button('setupNext'))
      await waitFor(() => expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true))
      await act(async () => {
        resolve(proxy())
      })
      expect(screen.queryByText(t('vi', 'setupProxyReady'))).toBeNull()
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(preferences()).toBeNull()
    },
  )
})
