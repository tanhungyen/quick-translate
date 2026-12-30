import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { vi } from 'vitest'
import App from './App'
import { t, type CopyKey } from './i18n'
import type { Locale } from './types'

const local = { configured: true, masked: '•••• k_62', outcome: 'checked' }
const button = (name: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('button', { name: t(locale, name) })
const message = (name: CopyKey, locale: Locale = 'vi') => screen.findByText(t(locale, name))
const check = (id: unknown) => ({ kind: 'checked', requestId: id, model: 'gemini-3.6-flash' })
const reply = (id: unknown) => ({
  kind: 'translated',
  requestId: id,
  translation: 'Điện trở R1',
  warnings: ['Giữ nguyên R1'],
  targetLanguage: 'vi',
  detectedSourceLanguage: 'ko',
  timing: { totalMs: 23 },
})

function start() {
  const invoke = vi
    .fn<(cmd: string, args: { id?: string; action: string }) => Promise<unknown>>()
    .mockImplementation(async (cmd, { id, action }) => {
      if (cmd === 'gemini_key') return local
      return action === 'translate' ? reply(id) : check(id)
    })
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  localStorage.setItem('qt.settings', JSON.stringify({ providerMode: 'byok' }))
  const user = userEvent.setup()
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  const direct = () =>
    invoke.mock.calls.filter(([cmd]) => cmd === 'gemini_request').map(([, args]) => args)
  return { user, invoke, direct }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unexpected network')))
})

it('keeps local checks and test results distinct, drops online status on key changes', async () => {
  const { user, invoke, direct } = start()
  await user.type(screen.getByRole('textbox'), 'R1')
  await user.click(button('settings'))
  expect(await screen.findByText(local.masked)).toBeVisible()
  await user.click(button('keyCheck'))
  expect(await message('keyChecked')).toBeVisible()
  expect(direct()).toHaveLength(0)
  expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
  await user.click(button('geminiTest'))
  expect(await message('geminiConnected')).toBeVisible()
  expect(direct()).toEqual([
    { action: 'test', route: { mode: 'fast', model: 'gemini-3.6-flash' }, id: expect.any(String) },
  ])
  await user.click(screen.getByRole('button', { name: 'VI' }))
  expect(await message('geminiConnected', 'en')).toBeVisible()
  invoke.mockResolvedValueOnce({ ...local, outcome: 'replaced', masked: '•••• k_73' })
  await user.click(button('keyReplace', 'en'))
  expect(await message('keyReplaced', 'en')).toBeVisible()
  expect(screen.queryByText(t('en', 'geminiConnected'))).toBeNull()
  expect(direct()).toHaveLength(1)
  expect(JSON.stringify(localStorage)).not.toMatch(/R1|k_62|k_73|geminiConnected/)
  expect(fetch).not.toHaveBeenCalled()
})

it('shares a single initial vault lookup in StrictMode and rereads locally on focus', async () => {
  const { user, invoke, direct } = start()
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  expect(invoke).toHaveBeenCalledTimes(1)
  await user.type(screen.getByRole('textbox'), 'R1')
  invoke.mockResolvedValueOnce({ configured: false, masked: null, outcome: 'checked' })
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await message('geminiNoKey')
  expect(button('translateNow')).toBeDisabled()
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  expect(button('translateNow')).toBeEnabled()
  expect(direct()).toHaveLength(0)
  expect(fetch).not.toHaveBeenCalled()
})

it('removes a stale success and mask on focus without starting another online test', async () => {
  const { user, invoke, direct } = start()
  await user.click(button('settings'))
  await screen.findByText(local.masked)
  await user.click(button('geminiTest'))
  await message('geminiConnected')
  invoke.mockResolvedValueOnce({ configured: false, masked: null, outcome: 'checked' })
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await message('keyMissing')
  expect(screen.queryByText(local.masked)).toBeNull()
  expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
  expect(direct()).toHaveLength(1)
})

it.each(['geminiNoKey', 'geminiChanged', 'geminiVault'] as const)(
  'updates local key controls after %s without retrying online',
  async (failure) => {
    const { user, invoke, direct } = start()
    await user.click(button('settings'))
    await screen.findByText(local.masked)
    invoke
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(
        failure === 'geminiChanged'
          ? { ...local, masked: '•••• t_99' }
          : { configured: false, masked: null, outcome: 'checked' },
      )
    await user.click(button('geminiTest'))
    if (failure === 'geminiChanged') await screen.findByText('•••• t_99')
    else await message('keyMissing')
    expect(screen.queryByText(local.masked)).toBeNull()
    expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
    expect(direct()).toHaveLength(1)
  },
)

it('disables further translation when the key is removed during preflight', async () => {
  const { user, invoke, direct } = start()
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  await user.type(screen.getByRole('textbox'), 'R1')
  invoke
    .mockRejectedValueOnce('geminiNoKey')
    .mockResolvedValueOnce({ configured: false, masked: null, outcome: 'checked' })
  await user.click(button('translateNow'))
  await waitFor(() => expect(button('translateNow')).toBeDisabled())
  expect(await message('geminiNoKey')).toBeVisible()
  expect(direct().map((op) => op.action)).toEqual(['check'])
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  expect(screen.queryByText(t('vi', 'geminiNoKey'))).toBeNull()
  expect(button('translateNow')).toBeEnabled()
  expect(direct().map((op) => op.action)).toEqual(['check'])
})

it.each([
  'geminiAccessDenied',
  'geminiQuota',
  'geminiKeyRejected',
  'geminiCheckTimeout',
  'geminiServerTimeout',
  'geminiTimeout',
  'geminiNetwork',
  'geminiRateLimit',
  'geminiModel',
] as const)('shows a distinct localized %s and keeps the stored key', async (code) => {
  const { user, invoke, direct } = start()
  await user.click(button('settings'))
  await screen.findByText(local.masked)
  invoke.mockRejectedValueOnce(code)
  await user.click(button('geminiTest'))
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', code))
  expect(screen.getByText(local.masked)).toBeVisible()
  expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
  await user.click(screen.getByRole('button', { name: 'VI' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(t('en', code))
  expect(direct()).toHaveLength(1)
  expect(button('geminiTest', 'en')).toBeEnabled()
})

it.each(['cancel', 'navigate'] as const)(
  'aborts the settings check on %s and ignores its late result',
  async (how) => {
    const { user, invoke, direct } = start()
    await user.click(button('settings'))
    await screen.findByText(local.masked)
    let finish!: (value: unknown) => void
    invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    await user.click(button('geminiTest'))
    await message('geminiChecking')
    for (const key of ['keyCheck', 'keyReplace', 'keyDelete'] as const)
      expect(button(key)).toBeDisabled()
    await user.click(button(how === 'cancel' ? 'cancel' : 'translate'))
    if (how === 'cancel') expect(await message('geminiCancelled')).toBeVisible()
    const id = direct()[0].id
    expect(direct()).toEqual([
      { action: 'test', id, route: { mode: 'fast', model: 'gemini-3.6-flash' } },
      { action: 'cancel', id },
    ])
    await act(async () => {
      finish(check(id))
    })
    expect(screen.queryByText(t('vi', 'geminiConnected'))).toBeNull()
  },
)

it('publishes only the validated translation, keeps it on quota failure and stores no new content', async () => {
  const { user, invoke, direct } = start()
  await waitFor(() => expect(screen.queryByText(t('vi', 'keyChecking'))).toBeNull())
  await user.type(screen.getByRole('textbox'), '저항 R1')
  expect(direct()).toHaveLength(0)
  await user.click(button('translateNow'))
  expect(await screen.findByText('Điện trở R1')).toBeVisible()
  expect(await message('geminiResult')).toBeVisible()
  expect(screen.queryByText(t('vi', 'lastSuccess'))).toBeNull()
  expect(screen.getByText('Giữ nguyên R1')).toBeVisible()
  expect(screen.queryByText(t('vi', 'mockResult'))).toBeNull()
  invoke.mockRejectedValueOnce('geminiQuota')
  await user.click(button('translateNow'))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(t('vi', 'geminiQuota')))
  expect(screen.getByText('Điện trở R1')).toBeVisible()
  expect(direct().map(({ action }) => action)).toEqual(['check', 'translate', 'check'])
  expect(JSON.stringify(localStorage)).not.toMatch(/저항|Điện trở|k_62|geminiQuota/)
  expect(localStorage.getItem('qt.history')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('measures both phases, surfaces the server delay and never retries a POST', async () => {
  const { user, invoke, direct } = start()
  const metrics = {
    checks: 1,
    checkMs: 38,
    generationMs: 0,
    status: 200,
    retryAfter: null,
    generation: false,
  }
  invoke.mockImplementation(async (cmd, { id, action }) => {
    if (cmd === 'gemini_key') return local
    if (action === 'check') return { receipt: check(id), metrics }
    return {
      failure: 'geminiService',
      metrics: {
        ...metrics,
        checks: 0,
        checkMs: 2,
        generationMs: 310,
        status: 503,
        retryAfter: 14,
        generation: true,
      },
    }
  })
  await user.type(screen.getByRole('textbox'), 'private fixture')
  await user.click(button('translateNow'))
  expect(await message('geminiService')).toBeVisible()
  for (const text of [
    'HTTP 503',
    '40 ms',
    '310 ms',
    t('vi', 'waitBeforeRetry', { count: 14 }),
    t('vi', 'chargeWarning'),
  ])
    expect(screen.getByText(text)).toBeVisible()
  expect(direct().map((item) => item.action)).toEqual(['check', 'translate'])
  expect(JSON.stringify(localStorage)).not.toMatch(/private fixture|generationMs|retryAfter/)
  await user.click(button('diagClear'))
  expect(screen.queryByText('HTTP 503')).toBeNull()
})
