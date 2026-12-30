import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { defaultSettings } from './data'
import { defaultModels } from './domain/geminiModels'
import { ServiceDialog } from './ServiceDialog'
import { t } from './i18n'

const profile = {
  id: 'a'.repeat(32),
  revision: 'b'.repeat(32) + '-0',
  configured: false,
  config: { name: 'Demo', base: 'https://example.org/v1', model: 'm', quality: '' },
}
function show(purpose: 'quick' | 'image' | 'screen', configured: boolean) {
  const invoke = vi
    .fn()
    .mockResolvedValue({ configured, masked: configured ? '•••• aB_7' : null, outcome: 'checked' })
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const pick = vi.fn()
  render(
    <ServiceDialog
      purpose={purpose}
      settings={{ ...defaultSettings, customId: profile.id }}
      profiles={[profile]}
      models={defaultModels}
      onPick={pick}
      onClose={vi.fn()}
    />,
  )
  const gemini = screen.getByRole('button', { name: /Gemini BYOK/ })
  return { invoke, confirm, pick, gemini }
}

it('keeps credential access out of the Quick picker and requires an explicit destination', async () => {
  const { invoke, confirm, pick, gemini } = show('quick', true)
  await Promise.resolve()
  expect(invoke).not.toHaveBeenCalled()
  expect(gemini).toBeEnabled()
  expect(pick).not.toHaveBeenCalled()
  fireEvent.click(gemini)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(t('vi', 'onceAsk')))
  expect(pick).toHaveBeenCalledExactlyOnceWith({ providerMode: 'byok' })
  expect(invoke).not.toHaveBeenCalled()
})
it('checks only local status from main and confirms the correct image model', async () => {
  const { invoke, confirm, pick, gemini } = show('image', true)
  await waitFor(() => expect(gemini).toBeEnabled())
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    'gemini_key',
    { action: 'status', locale: 'vi' },
    undefined,
  )
  fireEvent.click(gemini)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(defaultModels.imageModel))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(t('vi', 'onceOcrAsk')))
  expect(pick).toHaveBeenCalledExactlyOnceWith({ providerMode: 'byok' })
})
it('does not offer unconfigured Gemini, Mock mode or the last failed service as fallback', async () => {
  const { invoke, gemini, pick } = show('screen', false)
  await waitFor(() => expect(invoke).toHaveBeenCalledOnce())
  expect(gemini).toBeDisabled()
  expect(screen.getByRole('button', { name: /Demo/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Mock/ })).toBeDisabled()
  expect(pick).not.toHaveBeenCalled()
})
