import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { vi } from 'vitest'
import App from './App'
import {
  defaultModels,
  modelName,
  modelOptions,
  priceDate,
  type ModelRoute,
  type ModelSelection,
} from './domain/geminiModels'
import { t, type CopyKey } from './i18n'
import { storage } from './storage'
import type { Locale } from './types'

const chosen = {
  ...defaultModels,
  fastModel: 'gemini-3.5-flash-lite',
  qualityModel: 'gemini-3.8-flash',
} as const
const local = { outcome: 'checked', configured: true, masked: '•••• Q_92' }
const missing = { outcome: 'checked', configured: false, masked: null }
const button = (key: CopyKey, locale: Locale = 'vi') =>
  screen.getByRole('button', { name: t(locale, key) })
const selector = (key: CopyKey, locale: Locale = 'vi') =>
  within(screen.getByRole('dialog')).getByRole('combobox', { name: t(locale, key) })
const msg = (key: CopyKey, locale: Locale = 'vi') => screen.findByText(t(locale, key))
const record = 'qt.geminiModels.v2'
type Op = {
  id: string
  action: string
  models?: ModelSelection
  route?: ModelRoute
  model?: string
  payload?: { mode: string; sourceLanguage: string }
}
const valid = (op: Op) => ({ kind: 'verified', requestId: op.id, models: op.models })
const text = (op: Op) => ({
  kind: 'translated',
  requestId: op.id,
  targetLanguage: 'vi',
  detectedSourceLanguage: 'ko',
  translation: 'Bản mẫu',
  warnings: ['R1'],
  timing: { totalMs: 5 },
})
function open(hasKey = true) {
  const ipc = vi.fn<(op: Op) => Promise<unknown>>().mockImplementation(async (op) => {
    if (op.action === 'validate') return valid(op)
    if (op.action === 'translate') return text(op)
    return { kind: 'checked', requestId: op.id, model: op.route?.model }
  })
  const invoke = vi.fn(async (cmd: string, op: Op) =>
    cmd === 'gemini_key' ? (hasKey ? local : missing) : ipc(op),
  )
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const user = userEvent.setup()
  const { unmount } = render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  const settings = async (locale: Locale = 'vi') => {
    await user.click(button('settings', locale))
    await msg(hasKey ? 'keyStored' : 'keyMissing', locale)
    await user.click(button('modelsOpen', locale))
    await screen.findByRole('dialog')
  }
  return { user, ipc, unmount, settings }
}

beforeAll(() => {
  // jsdom handles the open state but lacks the native top layer. Edge/WebView2 cover real focus.
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true
    }
    HTMLDialogElement.prototype.close = function () {
      this.open = false
    }
  }
})
beforeEach(() => {
  localStorage.clear()
  storage.saveSettings({ ...storage.settings(), providerMode: 'byok' })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('Unexpected network')))
})

it('offers only compatible models, keeps credentials out of the dialog and checks unchanged values without writing', async () => {
  const { user, settings, ipc } = open()
  await settings()
  const panel = within(screen.getByRole('dialog'))
  expect(panel.queryByText(local.masked)).toBeNull()
  expect(panel.queryByRole('textbox')).toBeNull()
  expect(panel.getAllByRole('combobox')).toHaveLength(3)
  for (const key of ['fast', 'quality', 'image'] as const) {
    expect(selector(key)).toHaveValue(defaultModels.fastModel)
    expect(
      within(selector(key))
        .getAllByRole('option')
        .map((x) => x.textContent),
    ).toEqual(modelOptions.map(modelName))
  }
  expect(button('modelsDefault')).toBeDisabled()
  expect(ipc).not.toHaveBeenCalled()
  await user.click(button('modelsCheck'))
  expect(await msg('modelsVerified')).toBeVisible()
  expect(ipc).toHaveBeenCalledExactlyOnceWith({
    action: 'validate',
    id: expect.stringMatching(/^[0-9a-f]{32}$/),
    models: defaultModels,
  })
  expect(localStorage.getItem(record)).toBeNull()
  await user.click(button('cancel'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})

it('saves all three choices together, routes each mode and its test to the saved model and restores defaults only after verification', async () => {
  const previous = localStorage.getItem('qt.settings')
  const { user, settings, ipc, unmount } = open()
  await user.type(screen.getByRole('textbox'), 'sample R1')
  await settings()
  await user.selectOptions(selector('fast'), chosen.fastModel)
  await user.selectOptions(selector('quality'), chosen.qualityModel)
  expect(ipc).not.toHaveBeenCalled()
  expect(storage.models()).toEqual(defaultModels)
  await user.click(button('modelsSave'))
  expect(await msg('modelsSuccess')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(ipc).toHaveBeenCalledExactlyOnceWith({
    action: 'validate',
    id: expect.any(String),
    models: chosen,
  })
  expect(storage.models()).toEqual(chosen)
  expect(localStorage.getItem('qt.settings')).toBe(previous)
  await msg('keyStored')
  await user.click(button('geminiTest'))
  await msg('geminiConnected')
  expect(ipc.mock.calls.at(-1)?.[0]).toMatchObject({
    action: 'test',
    route: { mode: 'fast', model: chosen.fastModel },
  })
  await user.click(button('translate'))
  expect(screen.getByRole('textbox')).toHaveValue('sample R1')
  for (const [mode, model] of [
    ['fast', chosen.fastModel],
    ['quality', chosen.qualityModel],
  ] as const) {
    await user.click(button(mode))
    await waitFor(() => expect(button('translateNow')).toBeEnabled())
    expect(screen.queryByText(modelName(model))).toBeNull()
    await user.click(button('translateNow'))
    await screen.findByText('Bản mẫu')
    const [get, post] = ipc.mock.calls.slice(-2).map(([op]) => op)
    expect(get).toEqual({ action: 'check', route: { model, mode }, id: expect.any(String) })
    expect(post).toMatchObject({ action: 'translate', model, id: get.id, payload: { mode } })
    expect(post.payload).not.toHaveProperty('model')
  }
  expect(JSON.stringify(localStorage)).not.toMatch(/Q_92|sample R1|Bản mẫu|verified|configured/)
  unmount()
  const next = open()
  await next.settings()
  expect(selector('fast')).toHaveValue(chosen.fastModel)
  expect(selector('quality')).toHaveValue(chosen.qualityModel)
  await next.user.click(button('modelsDefault'))
  expect(storage.models()).toEqual(chosen)
  expect(next.ipc).not.toHaveBeenCalled()
  await next.user.click(button('modelsSave'))
  await msg('modelsSuccess')
  expect(storage.models()).toEqual(defaultModels)
  expect(fetch).not.toHaveBeenCalled()
})

it('permits an independent image-only change, without sending an image or changing text defaults', async () => {
  const { user, ipc, settings } = open()
  await user.click(screen.getByRole('button', { name: 'VI' }))
  await settings('en')
  expect(await msg('modelsImage', 'en')).toBeVisible()
  await user.selectOptions(selector('image', 'en'), chosen.qualityModel)
  await user.click(button('modelsSave', 'en'))
  await msg('modelsSuccess', 'en')
  const models = { ...defaultModels, imageModel: chosen.qualityModel }
  expect(ipc).toHaveBeenCalledExactlyOnceWith({
    action: 'validate',
    id: expect.any(String),
    models,
  })
  expect(storage.models()).toEqual(models)
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps editing available offline but blocks saving without a key', async () => {
  const { user, ipc, settings } = open(false)
  await settings()
  expect(await msg('modelsMissing')).toBeVisible()
  await user.selectOptions(selector('fast'), chosen.fastModel)
  expect(button('modelsSave')).toBeDisabled()
  await user.click(button('modelsClose'))
  expect(storage.models()).toEqual(defaultModels)
  expect(ipc).not.toHaveBeenCalled()
})

it('keeps the current Fast result when only the Image or Quality choice changes', async () => {
  const { user, settings, ipc } = open()
  await user.type(screen.getByRole('textbox'), 'sample R1')
  await user.click(button('translateNow'))
  await screen.findByText('Bản mẫu')
  await settings()
  await user.selectOptions(selector('image'), chosen.fastModel)
  await user.click(button('modelsSave'))
  await msg('modelsSuccess')
  await user.click(button('translate'))
  expect(screen.getByText('Bản mẫu')).toBeVisible()
  localStorage.setItem(
    record,
    JSON.stringify({ ...storage.models(), qualityModel: chosen.qualityModel }),
  )
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, key: record }))
  })
  expect(screen.getByText('Bản mẫu')).toBeVisible()
  expect(ipc.mock.calls.map(([op]) => op.action)).toEqual(['check', 'translate', 'validate'])
})

it('discards a competing draft even when the storage event has not arrived yet', async () => {
  const { user, settings, ipc } = open()
  await settings()
  await user.selectOptions(selector('image'), chosen.fastModel)
  ipc.mockImplementationOnce(async (op) => {
    localStorage.setItem(record, JSON.stringify(chosen))
    return valid(op)
  })
  await user.click(button('modelsSave'))
  await msg('modelsChanged')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(storage.models()).toEqual(chosen)
  expect(screen.queryByText(t('vi', 'modelsSuccess'))).toBeNull()
})

it.each(['cancel', 'close', 'unmount', 'another window'])(
  'cancels a pending verification on %s and never saves a late success',
  async (how) => {
    const { ipc, user, settings, unmount } = open()
    await settings()
    let release!: () => void
    ipc.mockImplementationOnce(
      (op) =>
        new Promise((resolve) => {
          release = () => resolve(valid(op))
        }),
    )
    await user.selectOptions(selector('fast'), chosen.fastModel)
    await user.click(button('modelsSave'))
    await msg('modelsChecking')
    expect(selector('fast')).toBeDisabled()
    expect(button('modelsSave')).toBeDisabled()
    if (how === 'cancel') {
      await user.click(button('cancel'))
      expect(await msg('modelsCancelled')).toBeVisible()
      expect(selector('fast')).toBeEnabled()
    } else if (how === 'close')
      fireEvent(
        screen.getByRole('dialog'),
        new Event('cancel', { bubbles: false, cancelable: true }),
      )
    else if (how === 'unmount') unmount()
    else {
      localStorage.setItem(record, JSON.stringify(chosen))
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', { storageArea: localStorage, key: record }),
        )
      })
      expect(await msg('modelsChanged')).toBeVisible()
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    expect(ipc.mock.calls[1][0]).toEqual({ action: 'cancel', id: ipc.mock.calls[0][0].id })
    await act(async () => release())
    expect(storage.models()).toEqual(how === 'another window' ? chosen : defaultModels)
    expect(ipc).toHaveBeenCalledTimes(2)
  },
)

it.each([
  'wrong ID',
  'wrong models',
  'extra data',
  'not selected',
  'bad error',
  'unknown error',
  'unconfigured',
  'key changed',
  'timeout',
])('keeps the prior record after %s', async (how) => {
  const { ipc, user, settings } = open()
  await settings()
  const failed = { kind: 'rejected', model: chosen.fastModel, problem: 'geminiModel' }
  ipc.mockImplementationOnce(async (op) => {
    if (how === 'wrong ID') return { ...valid(op), requestId: 'wrong' }
    if (how === 'wrong models') return { ...valid(op), models: defaultModels }
    if (how === 'extra data') return { ...valid(op), detail: 'private detail' }
    if (how === 'not selected') return { ...failed, requestId: op.id, model: chosen.qualityModel }
    if (how === 'bad error') return { ...failed, requestId: op.id, problem: 'private detail' }
    if (how === 'unknown error') throw Error('private detail')
    if (how === 'key changed') return { ...failed, requestId: op.id, problem: 'geminiChanged' }
    if (how === 'timeout') return { ...failed, requestId: op.id, problem: 'geminiTimeout' }
    return { ...failed, requestId: op.id }
  })
  await user.selectOptions(selector('fast'), chosen.fastModel)
  await user.click(button('modelsSave'))
  const alert = await within(screen.getByRole('dialog')).findByRole('alert')
  const error =
    how === 'unconfigured'
      ? 'geminiModel'
      : how === 'timeout'
        ? 'geminiTimeout'
        : how === 'key changed'
          ? 'geminiChanged'
          : 'geminiInvalidReply'
  expect(alert).toHaveTextContent(t('vi', error))
  if (error !== 'geminiInvalidReply') expect(alert).toHaveTextContent(modelName(chosen.fastModel))
  expect(alert).not.toHaveTextContent('private detail')
  expect(storage.models()).toEqual(defaultModels)
  expect(ipc).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(button('modelsSave')).toBeEnabled())
  await user.click(button('modelsSave'))
  await msg('modelsSuccess')
  expect(storage.models()?.fastModel).toBe(chosen.fastModel)
})

it('blocks invalid saved models and can explicitly repair them', async () => {
  localStorage.setItem(record, '{}')
  const { ipc, settings, user } = open()
  await user.type(screen.getByRole('textbox'), 'R1')
  await msg('modelsInvalid')
  expect(button('translateNow')).toBeDisabled()
  await settings()
  await msg('modelsRepair')
  expect(ipc).not.toHaveBeenCalled()
  expect(localStorage.getItem(record)).toBe('{}')
  await user.click(button('modelsSave'))
  await msg('modelsSuccess')
  expect(storage.models()).toEqual(defaultModels)
})

it('reports persistence failure without applying a successful check', async () => {
  const { user, settings } = open()
  await settings()
  await user.selectOptions(selector('fast'), chosen.fastModel)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('storage denied')
  })
  await user.click(button('modelsSave'))
  expect(await msg('modelsFailed')).toBeVisible()
  expect(storage.models()).toEqual(defaultModels)
  expect(selector('fast')).toHaveValue(chosen.fastModel)
})

it('requires a matching preflight and cancels a pending translation if its model changes', async () => {
  localStorage.setItem(record, JSON.stringify(chosen))
  const { user, ipc } = open()
  await user.type(screen.getByRole('textbox'), 'R1')
  ipc.mockImplementationOnce(async (op) => ({
    kind: 'checked',
    requestId: op.id,
    model: defaultModels.fastModel,
  }))
  await user.click(button('translateNow'))
  await msg('geminiInvalidReply')
  expect(ipc).toHaveBeenCalledTimes(1)
  let release!: () => void
  ipc.mockImplementationOnce(
    (op) =>
      new Promise((resolve) => {
        release = () => resolve({ kind: 'checked', requestId: op.id, model: op.route?.model })
      }),
  )
  await user.click(button('translateNow'))
  localStorage.setItem(record, JSON.stringify(defaultModels))
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, key: record }))
  })
  await act(async () => release())
  expect(ipc.mock.calls.map(([op]) => op.action)).toEqual(['check', 'check', 'cancel'])
  expect(screen.queryByText('Bản mẫu')).toBeNull()
  expect(storage.models()?.fastModel).toBe(defaultModels.fastModel)
  expect(screen.queryByText(modelName(defaultModels.fastModel))).toBeNull()
})

it.each(['auto', 'und', 'mul', 'zxx'])(
  'offers a source correction without automatic resubmission when detected language is %s',
  async (code) => {
    const { user, ipc } = open()
    ipc.mockImplementation(async (op) =>
      op.action === 'check'
        ? { kind: 'checked', requestId: op.id, model: op.route?.model }
        : {
            ...text(op),
            detectedSourceLanguage: op.payload?.sourceLanguage === 'auto' ? code : 'ko',
          },
    )
    await user.type(screen.getByRole('textbox'), 'R1')
    await user.click(button('translateNow'))
    expect(await msg('sourceUnsure')).toBeVisible()
    expect(screen.queryByText(t('vi', 'sourceUnverified'))).toBeNull()
    expect(screen.getByText('Bản mẫu')).toBeVisible()
    expect(screen.queryByText(t('vi', 'lastSuccess'))).toBeNull()
    await user.click(button('sourceChoose'))
    const source = screen.getByRole('combobox', { name: t('vi', 'sourceLanguage') })
    expect(source).toHaveFocus()
    await user.selectOptions(source, 'ko')
    expect(screen.getByRole('textbox')).toHaveValue('R1')
    expect(screen.queryByText(t('vi', 'sourceUnsure'))).toBeNull()
    expect(ipc).toHaveBeenCalledTimes(2)
    await user.click(button('translateNow'))
    expect(await screen.findByText('Bản mẫu')).toBeVisible()
    expect(screen.queryByText(t('vi', 'sourceUnsure'))).toBeNull()
    expect(ipc.mock.calls[3][0].payload?.sourceLanguage).toBe('ko')
    expect(localStorage.getItem('qt.history')).toBeNull()
  },
)

const fresh = [
  'gemini-4-hydrogen',
  'gemini-4-carbon',
  'gemini-helium',
  'gemini-5-example',
  chosen.fastModel,
]
const listReply = (op: Op, models = fresh) => ({ kind: 'listed', requestId: op.id, models })
const probed = (op: Op) => ({ kind: 'probed', requestId: op.id, ...op.route })

it('renders the Vietnamese pricing date as text and returns focus when dismissing the sample', async () => {
  const { user, settings, ipc } = open()
  await settings()
  expect(screen.getByRole('dialog')).toHaveTextContent(priceDate.split('-').reverse().join('/'))
  await user.click(button('modelsTryQuality'))
  await user.click(button('modelsBack'))
  expect(button('modelsTryQuality')).toHaveFocus()
  expect(ipc).not.toHaveBeenCalled()
})

it('refreshes without overwriting a draft, distinguishes pricing and keeps the alpha.6 record', async () => {
  localStorage.setItem('qt.geminiModels', JSON.stringify(chosen))
  const { user, settings, ipc } = open()
  await settings()
  await user.selectOptions(selector('quality'), defaultModels.qualityModel)
  ipc.mockImplementationOnce(async (op) => listReply(op))
  await user.click(button('modelsRefresh'))
  expect(await screen.findByText(t('vi', 'modelsListed', { count: fresh.length }))).toBeVisible()
  const byTier = within(selector('fast')).getAllByRole('group')
  expect(byTier.map((g) => g.getAttribute('label'))).toEqual([
    t('vi', 'modelsFreeTier'),
    t('vi', 'modelsPaidTier'),
    t('vi', 'modelsUnknownTier'),
    t('vi', 'modelsAbsent'),
  ])
  expect(within(byTier[1]).getByText('Gemini 4 Carbon')).toBeInTheDocument()
  expect(ipc).toHaveBeenCalledExactlyOnceWith({ action: 'list', id: expect.any(String) })
  expect(selector('quality')).toHaveValue(defaultModels.qualityModel)
  expect(selector('fast')).toHaveValue(chosen.fastModel)
  expect(within(selector('image')).queryByText('Gemini 5 Example')).toBeNull()
  expect(within(selector('fast')).getAllByText(modelName(chosen.fastModel))).toHaveLength(1)
  await user.selectOptions(selector('fast'), 'gemini-5-example')
  expect(selector('fast')).toHaveAccessibleDescription(
    expect.stringContaining(t('vi', 'modelsUnknownTier')),
  )
  await user.selectOptions(selector('fast'), 'gemini-helium')
  await user.selectOptions(selector('quality'), 'gemini-4-carbon')
  await user.selectOptions(selector('image'), 'gemini-4-hydrogen')
  expect(selector('fast')).toHaveAccessibleDescription(
    expect.stringContaining(t('vi', 'modelsFreeTier')),
  )
  expect(selector('quality')).toHaveAccessibleDescription(
    expect.stringContaining(t('vi', 'modelsPaidTier')),
  )
  expect(storage.models()).toEqual(chosen)
  await user.click(button('modelsSave'))
  await msg('modelsSuccess')
  const saved = {
    fastModel: 'gemini-helium',
    qualityModel: 'gemini-4-carbon',
    imageModel: 'gemini-4-hydrogen',
  }
  expect(storage.models()).toEqual(saved)
  expect(localStorage.getItem('qt.geminiModels')).toEqual(JSON.stringify(chosen))
  expect(ipc.mock.calls.map(([op]) => op.action)).toEqual(['list', 'validate'])
  await user.click(button('modelsOpen'))
  expect(selector('quality')).toHaveValue(saved.qualityModel)
  ipc.mockImplementationOnce(async (op) => listReply(op, []))
  await user.click(button('modelsRefresh'))
  expect(await msg('modelsEmpty')).toBeVisible()
  expect(selector('fast')).toHaveValue(saved.fastModel)
  expect(selector('fast')).toHaveAccessibleDescription(
    expect.stringContaining(t('vi', 'modelsAbsent')),
  )
  expect(storage.models()).toEqual(saved)
  await user.click(button('cancel'))
  await user.click(button('translate'))
  await user.type(screen.getByRole('textbox'), 'R1')
  await user.click(button('translateNow'))
  await screen.findByText('Bản mẫu')
  expect(ipc.mock.calls.at(-1)?.[0]).toMatchObject({ action: 'translate', model: saved.fastModel })
  expect(fetch).not.toHaveBeenCalled()
})
it('requires explicit sample confirmation, transmits only mode and ID and reports a quota failure separately', async () => {
  const { user, settings, ipc } = open()
  await user.type(screen.getByRole('textbox'), 'private draft')
  await settings()
  ipc.mockImplementationOnce(async (op) => listReply(op))
  await user.click(button('modelsRefresh'))
  await user.selectOptions(selector('quality'), 'gemini-4-carbon')
  await user.click(button('modelsTryQuality'))
  expect(await msg('modelsSample')).toBeVisible()
  expect(button('modelsBack')).toHaveFocus()
  await user.click(button('modelsBack'))
  expect(ipc).toHaveBeenCalledTimes(1)
  await user.click(button('modelsTryQuality'))
  ipc.mockRejectedValueOnce('geminiQuota')
  await user.click(button('modelsSendSample'))
  expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
    t('vi', 'geminiQuota'),
  )
  expect(ipc.mock.calls[1][0]).toEqual({
    action: 'probe',
    id: expect.any(String),
    route: { mode: 'quality', model: 'gemini-4-carbon' },
  })
  await user.click(button('modelsTryFast'))
  ipc.mockImplementationOnce(async (op) => probed(op))
  await user.click(button('modelsSendSample'))
  await msg('modelsProbePassed')
  expect(ipc.mock.calls.at(-1)?.[0].route).toEqual({ mode: 'fast', model: defaultModels.fastModel })
  await user.click(button('cancel'))
  await user.click(button('translate'))
  expect(screen.getByRole('textbox')).toHaveValue('private draft')
  expect(JSON.stringify([localStorage, sessionStorage, ipc.mock.calls])).not.toMatch(
    /private draft|Hello!|sample translated|probed/,
  )
  expect(localStorage.getItem(record)).toBeNull()
})
it('only opts in on request and refreshes once per opening even in StrictMode', async () => {
  const { user, settings, ipc } = open()
  await settings()
  const checkbox = () => screen.getByRole('checkbox', { name: t('vi', 'modelsRefreshAuto') })
  expect(checkbox()).not.toBeChecked()
  await user.click(checkbox())
  expect(storage.refreshModelsOnOpen()).toBe(true)
  expect(ipc).not.toHaveBeenCalled()
  await user.click(button('cancel'))
  ipc.mockImplementationOnce(async (op) => listReply(op))
  await user.click(button('modelsOpen'))
  await screen.findByText(t('vi', 'modelsListed', { count: fresh.length }))
  expect(checkbox()).toBeChecked()
  await user.click(checkbox())
  await user.click(button('cancel'))
  await user.click(button('modelsOpen'))
  expect(checkbox()).not.toBeChecked()
  expect(ipc).toHaveBeenCalledTimes(1)
  expect(storage.refreshModelsOnOpen()).toBe(false)
})
it('blocks every online model action without a key, even after opting into refresh', async () => {
  storage.setRefreshModelsOnOpen(true)
  const { ipc, settings } = open(false)
  await settings()
  for (const action of [
    'modelsRefresh',
    'modelsTryFast',
    'modelsTryQuality',
    'modelsCheck',
  ] as const)
    expect(button(action)).toBeDisabled()
  expect(ipc).not.toHaveBeenCalled()
})
it.each(['list', 'probe'] as const)(
  'cancels %s and discards late results without clearing previous choices',
  async (task) => {
    const { user, settings, ipc } = open()
    await settings()
    ipc.mockImplementationOnce(async (op) => listReply(op))
    await user.click(button('modelsRefresh'))
    await user.selectOptions(selector('fast'), 'gemini-helium')
    let finish!: () => void
    ipc.mockImplementationOnce(
      (op) =>
        new Promise((resolve) => {
          finish = () => resolve(task === 'list' ? listReply(op, []) : probed(op))
        }),
    )
    if (task === 'list') await user.click(button('modelsRefresh'))
    else {
      await user.click(button('modelsTryFast'))
      await user.click(button('modelsSendSample'))
    }
    await msg(task === 'list' ? 'modelsRefreshing' : 'modelsProbing')
    expect(button('modelsSave')).toBeDisabled()
    await user.click(button('cancel'))
    await act(async () => finish())
    expect(ipc.mock.calls.at(-1)?.[0]).toEqual({ action: 'cancel', id: ipc.mock.calls[1][0].id })
    expect(await msg(task === 'list' ? 'modelsStopList' : 'modelsStopSample')).toBeVisible()
    expect(selector('fast')).toHaveValue('gemini-helium')
    expect(within(selector('fast')).getByText('Gemini 5 Example')).toBeInTheDocument()
    expect(localStorage.getItem(record)).toBeNull()
  },
)
it('keeps the last complete list on network failure, without treating metadata as a sample success', async () => {
  const { user, settings, ipc } = open()
  await settings()
  ipc.mockImplementationOnce(async (op) => listReply(op))
  await user.click(button('modelsRefresh'))
  ipc.mockRejectedValueOnce('geminiNetwork')
  await user.click(button('modelsRefresh'))
  await msg('geminiNetwork')
  expect(screen.getByText(t('vi', 'modelsStale', { count: fresh.length }))).toBeVisible()
  expect(within(selector('fast')).getByText('Gemini Helium')).toBeInTheDocument()
  await user.click(button('modelsCheck'))
  await msg('modelsVerified')
  expect(screen.queryByText(t('vi', 'modelsProbePassed'))).toBeNull()
  expect(ipc.mock.calls.map(([op]) => op.action)).toEqual(['list', 'list', 'validate'])
})
