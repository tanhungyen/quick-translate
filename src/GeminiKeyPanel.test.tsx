import { StrictMode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import App from './App'
import { GeminiKeyPanel } from './GeminiKeyPanel'
import { t, type CopyKey } from './i18n'
import type { Locale } from './types'

const missing = { configured: false, masked: null, outcome: 'checked' }
const stored = { configured: true, masked: '•••• r_T4', outcome: 'checked' }
const button = (key: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('button', { name: t(locale, key) })
const message = (key: CopyKey, locale: Locale = 'vi') => screen.findByText(t(locale, key))

function desktop() {
  const invoke = vi.fn<(cmd: string, body: unknown) => Promise<unknown>>()
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  return invoke
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('qt.settings', '{}')
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
})

it('offers no key input or key actions in a browser', async () => {
  const user = userEvent.setup()
  render(<App />)
  await user.click(button('settings'))
  await user.selectOptions(screen.getByLabelText(t('vi', 'provider')), 'builtin.google')
  expect(await message('keyWindowsOnly')).toBeVisible()
  expect(document.querySelector('input,textarea')).toBeNull()
  expect(screen.queryByRole('button', { name: t('vi', 'keySave') })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'VI' }))
  expect(await message('keyWindowsOnly', 'en')).toBeVisible()
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps key management local and disables direct translation after deletion', async () => {
  const invoke = desktop()
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce({ ...stored, outcome: 'saved' })
    .mockResolvedValueOnce(stored)
    .mockResolvedValueOnce({ ...stored, outcome: 'cancelled' })
    .mockResolvedValueOnce({ ...stored, masked: '•••• 4a.X', outcome: 'replaced' })
    .mockResolvedValueOnce({ ...stored, masked: '•••• 4a.X', outcome: 'cancelled' })
    .mockResolvedValueOnce({ ...missing, outcome: 'deleted' })
    .mockResolvedValueOnce(missing)
  const user = userEvent.setup()
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  await user.click(button('settings'))
  const provider = screen.getByLabelText(t('vi', 'provider'))
  await user.selectOptions(provider, 'builtin.proxy')
  expect(invoke).not.toHaveBeenCalled()
  await user.selectOptions(provider, 'builtin.google')
  expect(await message('keyMissing')).toBeVisible()
  expect(screen.queryByRole('button', { name: t('vi', 'keyDelete') })).toBeNull()
  expect(document.querySelector('input, textarea')).toBeNull()
  await user.click(button('keySave'))
  expect(await message('keySaved')).toBeVisible()
  expect(screen.getByText(stored.masked)).toBeVisible()
  await user.click(button('keyCheck'))
  expect(await message('keyChecked')).toBeVisible()
  await user.click(button('keyReplace'))
  expect(await message('keyCancelled')).toBeVisible()
  expect(screen.getByText(stored.masked)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'VI' }))
  await user.click(button('keyReplace', 'en'))
  expect(await message('keyReplaced', 'en')).toBeVisible()
  expect(screen.queryByText(stored.masked)).toBeNull()
  await user.click(button('keyDelete', 'en'))
  expect(await message('keyCancelled', 'en')).toBeVisible()
  expect(screen.getByText('•••• 4a.X')).toBeVisible()
  expect(button('geminiTest', 'en')).toBeEnabled()
  expect(screen.queryByText(t('en', 'geminiConnected'))).toBeNull()
  await user.click(button('keyDelete', 'en'))
  expect(await message('keyDeleted', 'en')).toBeVisible()
  expect(screen.queryByText('•••• 4a.X')).toBeNull()
  expect(button('keySave', 'en')).toBeEnabled()
  expect(invoke.mock.calls).toEqual(
    ['status', 'save', 'status', 'replace', 'replace', 'delete', 'delete'].map((action, index) => [
      'gemini_key',
      { action, locale: index < 4 ? 'vi' : 'en' },
      undefined,
    ]),
  )
  await user.click(button('chooseDefault', 'en'))
  await user.click(button('translate', 'en'))
  expect(await message('geminiNoKey', 'en')).toBeVisible()
  await user.type(screen.getByRole('textbox'), 'hello')
  expect(button('translateNow', 'en')).toBeDisabled()
  expect(fetch).not.toHaveBeenCalled()
  expect(Object.keys(localStorage)).toEqual(['qt.settings'])
  expect(JSON.stringify(localStorage)).not.toMatch(/r_T4|4a\.X|••••|masked|configured/)
  expect(sessionStorage.length).toBe(0)
})

it('reads local status on reopening and only enables direct translation for a stored key', async () => {
  const invoke = desktop().mockResolvedValue(stored)
  const user = userEvent.setup()
  localStorage.setItem('qt.settings', JSON.stringify({ providerMode: 'byok' }))
  render(<App />)
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    'gemini_key',
    { action: 'status', locale: 'vi' },
    undefined,
  )
  await user.click(button('settings'))
  expect(await screen.findByText(stored.masked)).toBeVisible()
  await user.click(button('translate'))
  await user.type(screen.getByRole('textbox'), 'hello')
  expect(button('translateNow')).toBeEnabled()
  expect(fetch).not.toHaveBeenCalled()
  invoke.mockResolvedValue(missing)
  await user.click(button('settings'))
  expect(await message('keyMissing')).toBeVisible()
  expect(screen.queryByText(stored.masked)).toBeNull()
  await user.click(button('translate'))
  expect(await message('geminiNoKey')).toBeVisible()
  expect(button('translateNow')).toBeDisabled()
  expect(invoke.mock.calls.every(([cmd]) => cmd === 'gemini_key')).toBe(true)
})

it('disables competing actions and disregards results from an earlier settings visit', async () => {
  let resolve!: (result: unknown) => void
  const pending = new Promise((r) => {
    resolve = r
  })
  const invoke = desktop()
    .mockResolvedValueOnce(stored)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(missing)
  const user = userEvent.setup()
  const { unmount } = render(<GeminiKeyPanel locale="vi" />)
  await screen.findByText(stored.masked)
  await user.dblClick(button('keyReplace'))
  expect(await message('keyPending')).toBeVisible()
  for (const name of ['keyCheck', 'keyDelete', 'keyReplace'] as const)
    expect(button(name)).toBeDisabled()
  expect(invoke).toHaveBeenCalledTimes(2)
  unmount()
  render(<GeminiKeyPanel locale="en" />)
  expect(await message('keyMissing', 'en')).toBeVisible()
  await act(async () => {
    resolve({ ...stored, outcome: 'replaced' })
    await pending
  })
  expect(screen.queryByText(stored.masked)).toBeNull()
  expect(button('keySave', 'en')).toBeEnabled()
})

it.each([
  ['busy', 'keyBusy'],
  ['changed', 'keyChanged'],
  ['readFailed', 'keyReadFailed'],
  ['writeFailed', 'keyWriteFailed'],
  ['deleteFailed', 'keyDeleteFailed'],
  ['dialogFailed', 'keyDialogFailed'],
  ['unverified', 'keyUnverified'],
  ['unexpected OS details', 'keyFailure'],
] as const)('shows a localized safe error and requires a new check for %s', async (code, key) => {
  const invoke = desktop()
    .mockResolvedValueOnce(stored)
    .mockRejectedValueOnce(code)
    .mockResolvedValueOnce(stored)
  const user = userEvent.setup()
  render(<GeminiKeyPanel locale="vi" />)
  await screen.findByText(stored.masked)
  await user.click(button('keyReplace'))
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', key))
  expect(screen.queryByText(stored.masked)).toBeNull()
  expect(screen.queryByText('unexpected OS details')).toBeNull()
  expect(screen.queryByRole('button', { name: t('vi', 'keyDelete') })).toBeNull()
  await user.click(button('keyCheck'))
  expect(await screen.findByText(stored.masked)).toBeVisible()
  expect(invoke).toHaveBeenCalledTimes(3)
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each([
  null,
  { ...stored, masked: 'unexpected OS details' },
  { ...stored, masked: '•••• A1B2\n' },
  { ...stored, masked: '•••• xxxx1' },
  { ...stored, masked: null },
  { ...stored, configured: false },
  { ...stored, extra: 'unexpected OS details' },
  { ...stored, outcome: 'saved' },
  { ...missing, outcome: 'deleted' },
])('rejects malformed or mismatched status reply %#', async (reply) => {
  desktop().mockResolvedValueOnce(reply)
  render(<GeminiKeyPanel locale="en" />)
  expect(await screen.findByRole('alert')).toHaveTextContent(t('en', 'keyFailure'))
  expect(screen.queryByText(/unexpected OS details|••••/)).toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(1)
  expect(button('keyCheck', 'en')).toBeEnabled()
})
