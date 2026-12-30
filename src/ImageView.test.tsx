import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { builtInStyles, defaultSettings } from './data'
import { defaultModels } from './domain/geminiModels'
import { t } from './i18n'
import { createImageReader } from './infrastructure/imageOcr'
import { prepareImage } from './infrastructure/prepareImage'
import type { AppSettings } from './types'
import { ImageView } from './ImageView'

vi.mock('./infrastructure/imageOcr', () => ({ createImageReader: vi.fn() }))
vi.mock('./infrastructure/prepareImage', () => ({ prepareImage: vi.fn() }))

const read = vi.fn<ReturnType<typeof createImageReader>['read']>()
const invoke = vi.fn<(command: string, operation: Record<string, unknown>) => Promise<unknown>>()
const selectedModels = {
  ...defaultModels,
  fastModel: 'gemini-3.6-flash',
  imageModel: 'gemini-3.8-flash',
} as const

beforeEach(() => {
  read.mockReset().mockResolvedValue('R1 2.2 kΩ')
  invoke.mockReset().mockImplementation(async (_command: string, operation) => {
    if ('action' in operation && operation.action === 'status')
      return { configured: true, masked: '•••• aB_7', outcome: 'checked' }
    if ('action' in operation && operation.action === 'check')
      return {
        kind: 'checked',
        requestId: operation.id,
        model: (operation.route as { model: string }).model,
      }
    if ('action' in operation && operation.action === 'translate') {
      if (operation.model === 'gemini-3.8-flash') throw 'geminiServerTimeout'
      return {
        kind: 'translated',
        requestId: operation.id,
        detectedSourceLanguage: 'ko',
        targetLanguage: 'vi',
        translation: 'Điện trở R1 2.2 kΩ',
        warnings: [],
        timing: { totalMs: 10 },
      }
    }
    throw new Error('Unexpected test operation')
  })
  vi.mocked(createImageReader).mockReturnValue({ read, close: vi.fn() })
  vi.mocked(prepareImage).mockResolvedValue({
    image: new Blob(['prepared'], { type: 'image/jpeg' }),
    width: 800,
    height: 600,
  })
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  Object.defineProperties(URL, {
    createObjectURL: { value: vi.fn(() => 'blob:mock-image'), configurable: true },
    revokeObjectURL: { value: vi.fn(), configurable: true },
  })
})

it('reuses image OCR and tries the saved Fast model after a server timeout', async () => {
  const user = userEvent.setup()
  const onCopy = vi.fn()
  const settings: AppSettings = {
    ...defaultSettings,
    locale: 'vi',
    providerMode: 'byok',
    sourceLanguage: 'auto',
    targetLanguage: 'vi',
  }
  render(
    <ImageView
      settings={settings}
      models={selectedModels}
      styles={builtInStyles}
      onUpdate={vi.fn()}
      style={builtInStyles[0]}
      glossary={[]}
      onCopy={onCopy}
      onSettings={vi.fn()}
      onLanguage={vi.fn()}
    />,
  )

  await user.upload(
    screen.getByLabelText(t('vi', 'chooseFile')),
    new File(['image bytes'], 'sample.png', { type: 'image/png' }),
  )
  await user.click(await screen.findByRole('button', { name: t('vi', 'translateNow') }))
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'geminiServerTimeout'))
  expect(read).toHaveBeenCalledTimes(1)
  expect(read.mock.calls[0][0]).toBeInstanceOf(Blob)

  await user.click(
    screen.getByRole('button', {
      name: t('vi', 'geminiTryModel', { model: 'Gemini 3.6 Flash' }),
    }),
  )

  expect(await screen.findByText('Điện trở R1 2.2 kΩ')).toBeVisible()
  expect(screen.getByText('Gemini 3.6 Flash')).toBeVisible()
  expect(read).toHaveBeenCalledTimes(1)
  const calls = invoke.mock.calls.map(([, op]) => op)
  expect(calls.filter((op) => op.action === 'check').map((op) => op.route)).toEqual([
    { model: 'gemini-3.8-flash', mode: 'fast' },
    { model: 'gemini-3.6-flash', mode: 'fast' },
  ])
  expect(calls.filter((op) => op.action === 'translate').map((op) => op.model)).toEqual([
    'gemini-3.8-flash',
    'gemini-3.6-flash',
  ])
  expect(
    calls
      .filter((op) => op.action === 'translate')
      .map((op) => (op.payload as { sourceContent: string }).sourceContent),
  ).toEqual(['R1 2.2 kΩ', 'R1 2.2 kΩ'])
  expect(onCopy).not.toHaveBeenCalled()
})

const profile = {
  id: 'a'.repeat(32),
  revision: 'b'.repeat(32) + '-0',
  configured: false,
  config: { name: 'Office', base: 'https://example.org', quality: '', model: 'm' },
}
const image = (name = 'sample.png') => new File(['image bytes'], name, { type: 'image/png' })
const second = {
  ...profile,
  id: 'e'.repeat(32),
  revision: 'f'.repeat(32) + '-1',
  config: { name: 'Home', model: 'fast', quality: 'careful', base: 'https://home.example.org/v1' },
}
const translateNow = () => screen.findByRole('button', { name: t('vi', 'translateNow') })

function openImages(patch: Partial<AppSettings> = {}) {
  const user = userEvent.setup()
  const onCopy = vi.fn()
  invoke.mockResolvedValue({ value: 'translated text', ms: 10 })
  const props = {
    profile,
    profiles: [profile, second],
    settings: { ...defaultSettings, customId: profile.id, ...patch },
    models: null,
    styles: builtInStyles,
    onUpdate: vi.fn(),
    style: builtInStyles[0],
    glossary: [],
    onCopy,
    onSettings: vi.fn(),
    onLanguage: vi.fn(),
  }
  const view = render(<ImageView {...props} />)
  return { user, onCopy, props, ...view }
}

it('pastes from the page, then reads locally and sends only text on one click without a fee dialog', async () => {
  const { user, onCopy } = openImages()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.paste(document.body, { clipboardData: { files: [image()] } })
  const translate = await translateNow()
  expect(await screen.findByRole('img', { name: 'sample.png' })).toBeVisible()
  expect(screen.queryByRole('button', { name: t('vi', 'imageRead', { count: 1 }) })).toBeNull()
  expect(read).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()
  await user.click(translate)
  expect(await screen.findByText('translated text')).toBeVisible()
  const summary = await screen.findByText(t('vi', 'imageSourceRead'))
  const text = screen.getByText('R1 2.2 kΩ')
  expect(text).not.toBeVisible()
  await user.click(summary)
  expect(text).toBeVisible()
  await user.click(screen.getByRole('button', { name: t('vi', 'copySource') }))
  expect(onCopy).toHaveBeenCalledWith('R1 2.2 kΩ')
  await user.click(summary)
  expect(confirm).not.toHaveBeenCalled()
  expect(screen.getByText(t('vi', 'ocrReview') + ' ' + profile.config.base)).toBeVisible()
  expect(text).not.toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(invoke).toHaveBeenCalledOnce()
  expect(invoke.mock.calls[0].slice(0, 2)).toEqual([
    'chat_request',
    expect.objectContaining({
      payload: expect.objectContaining({ sourceContent: 'R1 2.2 kΩ', inputType: 'text' }),
    }),
  ])
  expect(invoke.mock.calls[0][1].payload).not.toHaveProperty('image')
  await user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(confirm).not.toHaveBeenCalled()
  expect(read).toHaveBeenCalledOnce()
  confirm.mockRestore()
})

it('accepts the Paste button and discards a cancelled OCR result before sending', async () => {
  const { user } = openImages()
  vi.spyOn(navigator.clipboard, 'read').mockResolvedValue([
    { types: ['image/png'], getType: async () => image(), presentationStyle: 'unspecified' },
  ])
  let resolve!: (text: string) => void
  read.mockReturnValueOnce(new Promise<string>((done) => (resolve = done)))
  await user.click(screen.getByRole('button', { name: t('vi', 'pasteImage') }))
  await user.click(await translateNow())
  expect(screen.getByText(t('vi', 'imageOcrReading'))).toBeVisible()
  expect(invoke).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: t('vi', 'cancel') }))
  expect(read.mock.calls[0][2].aborted).toBe(true)
  await act(async () => resolve('too late'))
  expect(invoke).not.toHaveBeenCalled()
  expect(screen.queryByText('too late')).toBeNull()
  expect(screen.queryByRole('button', { name: t('vi', 'switchRetry') })).toBeNull()
  await user.click(await translateNow())
  expect(await screen.findByText('translated text')).toBeVisible()
  expect(invoke).toHaveBeenCalledOnce()
})

it('translates only the selected image in a custom queue and reuses OCR on provider retry', async () => {
  const { user } = openImages()
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), [image('a.png'), image('b.png')])
  await user.click(await screen.findByText('a.png'))
  invoke.mockRejectedValueOnce('chatTimeout')
  await user.click(await translateNow())
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'chatTimeout'))
  expect(read).toHaveBeenCalledOnce()
  expect(invoke).toHaveBeenCalledOnce()
  await user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  expect(await screen.findByText('translated text')).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(invoke).toHaveBeenCalledTimes(2)
  await user.click(screen.getByText('b.png'))
  expect(await translateNow()).toBeEnabled()
  expect(screen.queryByText('translated text')).toBeNull()
  expect(invoke).toHaveBeenCalledTimes(2)
})

it('sends only the selected OCR to a confirmed alternate and labels its result without changing the default', async () => {
  const { user } = openImages()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), [
    image('one.png'),
    image('two.png'),
  ])
  await user.click(await screen.findByText('one.png'))
  await user.click(screen.getByRole('button', { name: t('vi', 'quality') }))
  invoke.mockResolvedValueOnce({ failure: 'chatRate', ms: 1, status: 429, retryAfter: 50 })
  await user.click(await translateNow())
  expect(await screen.findByRole('timer')).toBeVisible()
  const calls = () =>
    invoke.mock.calls.filter(([, op]) => op.action === 'translate').map(([, op]) => op)
  await user.click(screen.getByRole('button', { name: t('vi', 'switchRetry') }))
  expect(screen.getByRole('button', { name: /Office/ })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: /Home/ }))
  expect(calls()).toHaveLength(1)
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining('https://home.example.org/v1 · careful'),
  )
  expect(confirm.mock.calls[0][0]).not.toContain('R1 2.2')
  await user.click(screen.getByRole('button', { name: /Home/ }))
  expect(await screen.findByText('translated text')).toBeVisible()
  expect(screen.getByText(t('vi', 'onceResult') + ' Home')).toBeVisible()
  expect(screen.getByText('R1 2.2 kΩ')).not.toBeVisible()
  expect(screen.queryByRole('timer')).toBeNull()
  expect(read).toHaveBeenCalledOnce()
  expect(calls()).toHaveLength(2)
  expect(calls()[1]).toMatchObject({
    target: { id: second.id, revision: second.revision },
    payload: { sourceContent: 'R1 2.2 kΩ', mode: 'quality', inputType: 'text' },
  })
  expect(calls()[1].payload).not.toHaveProperty('image')
  await user.click(screen.getByRole('button', { name: t('vi', 'retryDefault') }))
  expect(calls()[2]).toMatchObject({ target: { id: profile.id } })
  expect(screen.queryByText(t('vi', 'onceResult') + ' Home')).toBeNull()
  expect(read).toHaveBeenCalledOnce()
  expect(confirm).toHaveBeenCalledTimes(2)
  await user.click(screen.getByText('two.png'))
  expect(await translateNow()).toBeEnabled()
  expect(screen.queryByText('translated text')).toBeNull()
})

it('allows switching after cancellation during image translation with the original OCR and no late overwrite', async () => {
  const { user, props } = openImages()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  let finish!: (value: unknown) => void
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), image())
  await user.click(await translateNow())
  expect(invoke).toHaveBeenCalledOnce()
  await user.click(screen.getByRole('button', { name: t('vi', 'cancel') }))
  expect(screen.queryByRole('alert')).toBeNull()
  await user.click(screen.getByRole('button', { name: t('vi', 'switchRetry') }))
  expect(screen.getByRole('button', { name: /Office/ })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: /Home/ }))
  expect(await screen.findByText('translated text')).toBeVisible()
  await act(async () => finish({ value: 'Too late', ms: 300 }))
  expect(screen.queryByText('Too late')).toBeNull()
  expect(screen.getByText('translated text')).toBeVisible()
  expect(confirm).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledOnce()
  expect(invoke.mock.calls.map(([, op]) => op.action)).toEqual(['translate', 'cancel', 'translate'])
  expect(invoke.mock.calls[2][1]).toMatchObject({
    target: { id: second.id },
    payload: invoke.mock.calls[0][1].payload,
  })
  expect(props.settings.customId).toBe(profile.id)
})

it('discards late image translations and offers no alternate without current valid OCR', async () => {
  const { user, props, rerender } = openImages()
  const alternate = () => screen.queryByRole('button', { name: t('vi', 'switchRetry') })
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), image())
  read.mockRejectedValueOnce(new Error())
  await user.click(await translateNow())
  expect(alternate()).toBeNull()
  invoke.mockRejectedValueOnce('chatTimeout')
  await user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  expect(alternate()).toBeEnabled()
  rerender(<ImageView {...props} settings={{ ...props.settings, sourceLanguage: 'en' }} />)
  expect(alternate()).toBeNull()
  rerender(<ImageView {...props} />)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  let finish!: (value: unknown) => void
  invoke.mockImplementation(async (_, op) =>
    op.action === 'translate'
      ? new Promise((resolve) => {
          finish = resolve
        })
      : null,
  )
  await user.click(alternate()!)
  await user.click(screen.getByRole('button', { name: /Home/ }))
  await user.click(screen.getByRole('button', { name: t('vi', 'cancel') }))
  expect(screen.getByText(t('vi', 'lastAttempt') + ' Home')).toBeVisible()
  await user.click(alternate()!)
  expect(screen.getByRole('button', { name: /Home/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Office/ })).toBeEnabled()
  await act(async () => finish({ value: 'discarded', ms: 10 }))
  expect(screen.queryByText('discarded')).toBeNull()
  expect(invoke.mock.calls.filter(([, op]) => op.action === 'cancel')).toHaveLength(1)
  expect(read).toHaveBeenCalledTimes(2)
})

it('does not send empty, oversized or unreadable OCR results to the custom provider', async () => {
  const { user } = openImages()
  read
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce('')
    .mockResolvedValueOnce('a'.repeat(10001))
  fireEvent.drop(screen.getByRole('region', { name: t('vi', 'image') }), {
    dataTransfer: { files: [image()] },
  })
  await user.click(await translateNow())
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'imageOcrError'))
  await user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  expect(await screen.findByText(t('vi', 'imageNoText'))).toBeVisible()
  await user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  expect(await screen.findByRole('alert')).toHaveTextContent(t('vi', 'imageOcrTooLong'))
  expect(screen.queryByRole('button', { name: t('vi', 'switchRetry') })).toBeNull()
  expect(read).toHaveBeenCalledTimes(3)
  expect(invoke).not.toHaveBeenCalled()
})

it('keeps offline extraction available without a configured provider', async () => {
  const { user } = openImages({ customId: undefined, providerMode: 'mock' })
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), image())
  await user.click(await screen.findByRole('button', { name: t('vi', 'imageRead', { count: 1 }) }))
  expect(await screen.findByText(t('vi', 'imageSourceRead'))).toBeVisible()
  expect(read).toHaveBeenCalledOnce()
  expect(invoke).not.toHaveBeenCalled()
})

it('ignores non-image paste, language dialogs and paste after leaving the image page', () => {
  const { unmount } = openImages()
  vi.mocked(prepareImage).mockClear()
  const dialog = document.querySelector('dialog')!
  dialog.open = true
  const imagePaste = { clipboardData: { files: [image()] } }
  expect(fireEvent.paste(dialog, imagePaste)).toBe(true)
  dialog.open = false
  expect(fireEvent.paste(document.body, { clipboardData: { files: [] } })).toBe(true)
  unmount()
  expect(fireEvent.paste(document.body, imagePaste)).toBe(true)
  expect(prepareImage).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()
})

it('discards pending OCR if the custom service changes and waits for another click', async () => {
  const { user, props, rerender } = openImages()
  let done!: (text: string) => void
  read.mockReturnValueOnce(new Promise<string>((resolve) => (done = resolve)))
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), image())
  await user.click(await translateNow())
  const updated = { ...profile, revision: 'c'.repeat(32) + '-1' }
  rerender(<ImageView {...props} profile={updated} />)
  expect(read.mock.calls[0][2].aborted).toBe(true)
  await act(async () => done('stale'))
  expect(invoke).not.toHaveBeenCalled()
  await user.click(await translateNow())
  expect(invoke).toHaveBeenCalledOnce()
  expect(invoke.mock.calls[0][1]).toMatchObject({
    target: { revision: updated.revision },
    payload: { sourceContent: 'R1 2.2 kΩ' },
  })
})

it('reads again only when the source language changes and translates the new reading', async () => {
  const { user, props, rerender } = openImages()
  await user.upload(screen.getByLabelText(t('vi', 'chooseFile')), image())
  await user.click(await translateNow())
  const target = { ...props.settings, targetLanguage: 'ja' }
  rerender(<ImageView {...props} settings={target} />)
  const retry = () => user.click(screen.getByRole('button', { name: t('vi', 'retryTranslation') }))
  await retry()
  expect(read).toHaveBeenCalledOnce()
  expect(invoke.mock.calls[1][1]).toMatchObject({ payload: { targetLanguage: 'ja' } })
  read.mockResolvedValueOnce('new text')
  rerender(<ImageView {...props} settings={{ ...target, sourceLanguage: 'en' }} />)
  await retry()
  expect(read).toHaveBeenCalledTimes(2)
  expect(invoke.mock.calls[2][1]).toMatchObject({
    payload: { sourceLanguage: 'en', sourceContent: 'new text' },
  })
  expect(screen.getByText('new text')).not.toBeVisible()
})
