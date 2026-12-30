import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import App from './App'
import { builtInStyles } from './data'
import { languageOption, t, type CopyKey } from './i18n'
import { createImageReader } from './infrastructure/imageOcr'
import { prepareImage } from './infrastructure/prepareImage'
import type { AppSettings, HistoryItem, TranslationResult } from './types'

const label = (key: CopyKey) => t('vi', key)
vi.mock('./infrastructure/prepareImage', () => ({ prepareImage: vi.fn() }))
vi.mock('./infrastructure/imageOcr', () => ({ createImageReader: vi.fn() }))
const readImage = vi.fn<ReturnType<typeof createImageReader>['read']>()
const button = (key: CopyKey) => screen.getByRole('button', { name: label(key) })
const source = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: label('source') })

function openWorkspace(settings?: Partial<AppSettings>) {
  if (settings || !localStorage.getItem('qt.settings'))
    localStorage.setItem('qt.settings', JSON.stringify(settings ?? {}))
  const user = userEvent.setup()
  const app = render(<App />)
  return { user, unmount: app.unmount }
}

function legacyItem(id: string): HistoryItem {
  return {
    id,
    requestId: id,
    sourceContent: 'Old text ' + id,
    translation: 'Bản cũ ' + id,
    detectedSourceLanguage: 'en',
    sourceLanguage: 'auto',
    targetLanguage: 'vi',
    mode: 'fast',
    styleName: 'Trung tính',
    inputType: 'text',
    createdAt: '2026-08-06T03:00:00Z',
    isFavorite: false,
    warnings: [],
    timing: { totalMs: 301 },
  }
}

const health = (configured: boolean, requiresAuth = false) =>
  Response.json({ ok: true, service: 'quick-translate-proxy', configured, requiresAuth })

const proxyInput = '창문을 여세요.'
const proxyResult: TranslationResult = {
  requestId: 'proxy-test',
  detectedSourceLanguage: 'ko',
  targetLanguage: 'vi',
  translation: 'Mở cửa sổ.',
  warnings: [],
  timing: { totalMs: 210 },
}

beforeEach(() => {
  localStorage.clear()
  readImage.mockReset()
  vi.mocked(createImageReader).mockReturnValue({ read: readImage, close: vi.fn() })
  vi.mocked(prepareImage)
    .mockReset()
    .mockResolvedValue({
      image: new Blob(['prepared'], { type: 'image/jpeg' }),
      width: 1,
      height: 1,
    })
  Object.defineProperties(URL, {
    createObjectURL: { value: vi.fn(() => 'blob:mock-image'), configurable: true },
    revokeObjectURL: { value: vi.fn(), configurable: true },
  })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Offline')))
})

describe('Quick Translate workspace', () => {
  it('reads locally on one click and retries only the affected text without reading or sending an image again', async () => {
    const { user } = openWorkspace({ providerMode: 'managed-proxy', translationMode: 'quality' })
    readImage.mockResolvedValueOnce('R1 2.2 kΩ').mockResolvedValueOnce('R2 2.2 kΩ')
    vi.mocked(fetch)
      .mockResolvedValueOnce(health(true))
      .mockResolvedValueOnce(Response.json(proxyResult))
      .mockResolvedValueOnce(health(true))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(health(true))
      .mockResolvedValueOnce(Response.json(proxyResult))
    await user.click(button('image'))
    const input = screen.getByLabelText(label('chooseFile'), { selector: 'input' })
    await user.upload(input, [
      new File(['fake'], 'same.png', { type: 'image/png' }),
      new File(['different'], 'same.png', { type: 'image/png' }),
    ])
    await screen.findByRole('button', { name: 'Dịch 2 ảnh' })
    expect(fetch).not.toHaveBeenCalled()
    expect(readImage).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Dịch 2 ảnh' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(label('unavailable'))
    expect(screen.getByText('R2 2.2 kΩ')).not.toBeVisible()
    await user.click(screen.getByText(label('imageSourceRead')))
    expect(screen.getByText('R2 2.2 kΩ')).toBeVisible()
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toMatch(/\/v1\/translate\/text$/)
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[1][1]?.body))
    expect(body).toMatchObject({
      inputType: 'text',
      sourceContent: 'R1 2.2 kΩ',
      targetLanguage: 'vi',
      mode: 'quality',
    })
    expect(JSON.stringify(body)).not.toMatch(/same.png|prepared|fileName|jpeg/)
    await user.click(button('fast'))
    await user.click(button('retryTranslation'))
    expect(await screen.findByText(proxyResult.translation)).toBeVisible()
    expect(fetch).toHaveBeenCalledTimes(6)
    expect(readImage).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[5][1]?.body))).toMatchObject({
      mode: 'fast',
      sourceContent: 'R2 2.2 kΩ',
    })
    const remove = screen.getByRole('button', { name: label('removeImage') + ' · same.png' })
    expect(remove.parentElement).toHaveClass('image-import-actions')
    await user.click(remove)
    expect(screen.queryByRole('list', { name: label('imageQueue') })).toBeNull()
    expect(screen.getByText('R1 2.2 kΩ')).not.toBeVisible()
    await user.click(screen.getByText(label('imageSourceRead')))
    expect(screen.getByText('R1 2.2 kΩ')).toBeVisible()
    expect(localStorage.getItem('qt.history')).toBeNull()
  })

  it('returns a local no-text result without a provider request', async () => {
    const { user } = openWorkspace({ providerMode: 'managed-proxy' })
    readImage.mockResolvedValue('')
    await user.click(button('image'))
    await user.upload(
      screen.getByLabelText(label('chooseFile'), { selector: 'input' }),
      new File(['blank'], 'blank.png', { type: 'image/png' }),
    )
    await user.click(await screen.findByRole('button', { name: label('translateNow') }))
    expect(await screen.findByText(label('imageNoText'))).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('pastes into the selection, copies both columns and can use the result as a new source', async () => {
    const { user } = openWorkspace({ sourceLanguage: 'en' })
    await user.type(source(), 'he--o')
    await navigator.clipboard.writeText('ll')
    source().setSelectionRange(2, 4)
    await user.click(button('pasteText'))
    await waitFor(() => expect(source()).toHaveValue('hello'))
    await user.click(button('translateNow'))
    expect(await screen.findByText('xin chào')).toBeVisible()
    await user.click(button('copyBoth'))
    expect(await navigator.clipboard.readText()).toBe('hello\n\nxin chào')
    await user.click(button('copySource'))
    expect(await navigator.clipboard.readText()).toBe('hello')
    await user.click(button('resultOnly'))
    expect(screen.queryByRole('textbox', { name: label('source') })).toBeNull()
    await user.click(button('retryTranslation'))
    expect(await screen.findByText('xin chào')).toBeVisible()
    await user.click(button('replaceSource'))
    expect(source()).toHaveValue('xin chào')
    expect(screen.getByText(label('emptyResult'))).toBeVisible()
    await user.click(button('swap'))
    expect(screen.getByRole('combobox', { name: label('sourceLanguage') })).toHaveValue('vi')
    expect(screen.getByRole('combobox', { name: label('targetLanguage') })).toHaveValue('en')
    await user.click(button('translateNow'))
    await screen.findByRole('button', { name: label('resultOnly') })
    await user.click(button('resultOnly'))
    await user.click(button('newTranslation'))
    expect(source()).toBeVisible()
    expect(source()).toHaveValue('')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('drops clipboard results that arrive after another edit', async () => {
    const { user } = openWorkspace()
    let finish!: (text: string) => void
    vi.spyOn(navigator.clipboard, 'readText').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    await user.click(button('pasteText'))
    await user.type(source(), 'new draft')
    await act(async () => finish('late clipboard content'))
    expect(source()).toHaveValue('new draft')
  })

  it('enforces the paste limit for long drafts and keeps complete Unicode characters', async () => {
    const { user } = openWorkspace()
    const full = 'a'.repeat(9999)
    fireEvent.change(source(), { target: { value: full } })
    source().setSelectionRange(full.length, full.length)
    await navigator.clipboard.writeText('😀')
    await user.click(button('pasteText'))
    expect(await screen.findByText(label('pasteLimited'))).toBeVisible()
    expect(source()).toHaveValue(full)

    const oversized = 'b'.repeat(10001)
    fireEvent.change(source(), { target: { value: oversized } })
    source().setSelectionRange(oversized.length, oversized.length)
    await navigator.clipboard.writeText('new')
    await user.click(button('pasteText'))
    expect(source()).toHaveValue(oversized)
  })

  it('searches localized languages and keeps private selections out of recent languages', async () => {
    const dialog = HTMLDialogElement.prototype
    if (!dialog.showModal) {
      dialog.showModal = function () {
        this.open = true
      }
      dialog.close = function () {
        this.open = false
      }
    }
    const { user, unmount } = openWorkspace()
    const picker = () => within(screen.getByRole('dialog'))
    await user.click(button('findSourceLanguage'))
    await user.type(picker().getByRole('searchbox'), 'tieng han')
    const korean = languageOption('ko', 'vi')
    const choice = picker().getByRole('button', { name: korean })
    expect(choice).toBeVisible()
    await user.click(picker().getByRole('button', { name: /Ghim ngôn ngữ/ }))
    await user.click(picker().getByRole('button', { name: korean }))
    await user.selectOptions(screen.getByRole('combobox', { name: label('targetLanguage') }), 'fr')
    expect(JSON.parse(localStorage.getItem('qt.favoriteLanguages')!)).toEqual(['ko'])
    expect(JSON.parse(localStorage.getItem('qt.recentLanguages')!)).toEqual(['fr', 'ko'])
    unmount()
    const reopened = openWorkspace({ privateMode: true })
    await reopened.user.click(button('findTargetLanguage'))
    expect(picker().getByRole('heading', { name: label('languageFavorites') })).toBeVisible()
    expect(picker().queryByRole('heading', { name: label('languageRecents') })).toBeNull()
    await reopened.user.type(picker().getByRole('searchbox'), 'Japanese')
    await reopened.user.click(picker().getByRole('button', { name: languageOption('ja', 'vi') }))
    expect(screen.getByRole('combobox', { name: label('targetLanguage') })).toHaveValue('ja')
    expect(JSON.parse(localStorage.getItem('qt.recentLanguages')!)).toEqual(['fr', 'ko'])
  })
  it('starts empty, labels simulation and translates fresh input offline without saving it', async () => {
    const { user } = openWorkspace()
    expect(source()).toHaveValue('')
    expect(button('translateNow')).toBeDisabled()
    expect(screen.getByText(label('emptyResult'))).toBeVisible()
    expect(screen.getByTitle(label('switchService'))).toHaveTextContent(label('mockProvider'))
    expect(screen.getByRole('img', { name: label('historyPaused') })).toBeVisible()
    expect(screen.queryByText(/\d+\s*ms$/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Đã nhận diện.*English/)).not.toBeInTheDocument()
    expect(screen.queryByText('xin chào')).not.toBeInTheDocument()

    await user.type(source(), 'hello')
    await user.click(button('translateNow'))
    expect(await screen.findByText('xin chào')).toBeVisible()
    expect(screen.getByText(label('mockResult'))).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
    expect(localStorage.getItem('qt.history')).toBeNull()
    expect(screen.queryByText(/Đã lưu vào lịch sử/)).not.toBeInTheDocument()
  })

  it('switches interface language and retains it when reopened', async () => {
    const { user, unmount } = openWorkspace()
    await user.click(screen.getByRole('button', { name: 'VI' }))
    expect(screen.getByRole('textbox', { name: t('en', 'source') })).toBeVisible()
    unmount()
    openWorkspace()
    expect(screen.getByRole('button', { name: t('en', 'image') })).toBeVisible()
  })

  it('explains unavailable BYOK instead of silently selecting simulation', async () => {
    const { user } = openWorkspace()
    await user.click(button('settings'))
    const provider = screen.getByRole('combobox', { name: label('provider') })
    await user.selectOptions(provider, 'builtin.google')
    expect(provider).toHaveValue('builtin.google')
    await user.click(button('chooseDefault'))
    expect(screen.getByText(label('byokHint'))).toBeVisible()
    await user.click(button('translate'))
    await user.type(source(), 'hello')
    expect(screen.getByText(label('byokHint'))).toBeVisible()
    expect(button('translateNow')).toBeDisabled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['unconfigured', 'unavailable', 'unauthorized'] as const)(
    'reports an %s proxy without submitting content or falling back to simulation',
    async (problem) => {
      if (problem === 'unconfigured') vi.mocked(fetch).mockResolvedValueOnce(health(false))
      if (problem === 'unauthorized') vi.mocked(fetch).mockResolvedValueOnce(health(true, true))
      const { user } = openWorkspace({ providerMode: 'managed-proxy' })
      expect(screen.queryByText(label('notChecked'))).toBeNull()
      await user.type(source(), 'hello')
      expect(fetch).not.toHaveBeenCalled()
      await user.click(button('translateNow'))
      expect(await screen.findByRole('alert')).toHaveTextContent(label(problem))
      expect(screen.queryByText(label('lastFailed'))).toBeNull()
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(String(vi.mocked(fetch).mock.calls[0][0])).toMatch(/\/health$/)
      expect(screen.queryByText('xin chào')).not.toBeInTheDocument()
      expect(localStorage.getItem('qt.history')).toBeNull()
    },
  )

  it('aborts pending translation when starting over and ignores late results', async () => {
    let complete!: (value: Response) => void
    const pending = new Promise<Response>((resolve) => {
      complete = resolve
    })
    vi.mocked(fetch).mockResolvedValueOnce(health(true)).mockReturnValueOnce(pending)
    const { user } = openWorkspace({ providerMode: 'managed-proxy' })
    await user.type(source(), proxyInput)
    await user.click(button('translateNow'))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    const signal = vi.mocked(fetch).mock.calls[1][1]?.signal
    await user.click(button('newTranslation'))
    expect(signal?.aborted).toBe(true)
    await act(async () => {
      complete(Response.json(proxyResult))
      await pending
    })
    expect(source()).toHaveValue('')
    expect(screen.queryByText(proxyResult.translation)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the last translation visible during refresh, cancellation and a failed retry', async () => {
    const { user } = openWorkspace({ providerMode: 'managed-proxy' })
    vi.mocked(fetch)
      .mockResolvedValueOnce(health(true))
      .mockResolvedValueOnce(Response.json(proxyResult))
      .mockResolvedValueOnce(health(true))
      .mockReturnValueOnce(new Promise(() => {}))
    await user.type(source(), proxyInput)
    await user.click(button('translateNow'))
    expect(await screen.findByText(proxyResult.translation)).toBeVisible()
    await user.click(button('translateNow'))
    expect(await screen.findByText(label('updating'))).toBeVisible()
    expect(screen.getByText(proxyResult.translation)).toBeVisible()
    expect(button('copy')).toBeEnabled()
    expect(button('translateNow')).toBeDisabled()
    await user.click(button('cancel'))
    expect(vi.mocked(fetch).mock.calls[3][1]?.signal?.aborted).toBe(true)
    expect(screen.getByText(proxyResult.translation)).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(button('translateNow'))
    expect(await screen.findByRole('alert')).toHaveTextContent(label('unavailable'))
    expect(screen.getByText(proxyResult.translation)).toBeVisible()
    expect(screen.queryByText(label('lastFailed'))).toBeNull()
    await user.type(source(), '!')
    expect(screen.queryByText(proxyResult.translation)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(localStorage.getItem('qt.history')).toBeNull()
  })

  it.each(['input', 'language', 'mode', 'navigate', 'unmount'] as const)(
    'aborts the pending connection check on %s and never submits stale text',
    async (change) => {
      let complete!: (value: Response) => void
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          complete = resolve
        }),
      )
      const { user, unmount } = openWorkspace({ providerMode: 'managed-proxy' })
      await user.type(source(), 'R1')
      await user.click(button('translateNow'))
      const signal = vi.mocked(fetch).mock.calls[0][1]?.signal
      if (change === 'input') await user.type(source(), '2')
      if (change === 'language')
        await user.selectOptions(
          screen.getByRole('combobox', { name: label('targetLanguage') }),
          'ko',
        )
      if (change === 'mode') await user.click(button('quality'))
      if (change === 'navigate') await user.click(button('settings'))
      if (change === 'unmount') unmount()
      expect(signal?.aborted).toBe(true)
      await act(async () => {
        complete(health(true))
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(localStorage.getItem('qt.history')).toBeNull()
    },
  )

  it('applies external settings without resubmitting, echoing changes or sharing editor content', async () => {
    vi.mocked(fetch).mockReturnValueOnce(new Promise(() => {}))
    const { user } = openWorkspace({ providerMode: 'managed-proxy' })
    await user.type(source(), proxyInput)
    await user.click(button('translateNow'))
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal
    const updated = JSON.stringify({
      providerMode: 'byok',
      privateMode: true,
      translationMode: 'quality',
      historyEnabled: false,
    })
    localStorage.setItem('qt.settings', updated)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          storageArea: localStorage,
          key: 'qt.settings',
          newValue: updated,
        }),
      )
    })
    expect(writes).not.toHaveBeenCalled()
    expect(signal?.aborted).toBe(true)
    expect(button('translateNow')).toBeDisabled()
    expect(screen.getByText(label('byokHint'))).toBeVisible()
    expect(button('quality')).toHaveAttribute('aria-pressed', 'true')
    expect(source()).toHaveValue(proxyInput)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('qt.history')).toBeNull()
  })

  it('keeps the displayed translation when only the interface locale changes externally', async () => {
    const { user } = openWorkspace()
    await user.type(source(), 'hello')
    await user.click(button('translateNow'))
    expect(await screen.findByText('xin chào')).toBeVisible()
    const settings = JSON.parse(localStorage.getItem('qt.settings')!)
    localStorage.setItem('qt.settings', JSON.stringify({ ...settings, locale: 'en' }))
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { storageArea: localStorage, key: 'qt.settings' }),
      )
    })
    expect(screen.getByText(t('en', 'mockResult'))).toBeVisible()
    expect(screen.getByText('xin chào')).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('prevents new terms from exceeding the library limit and leaves an older list intact', async () => {
    const glossary = Array.from({ length: 1000 }, (_, i) => ({
      id: 'id' + i,
      source: 'R' + i,
      target: 'R' + i,
    }))
    localStorage.setItem('qt.glossary', JSON.stringify(glossary))
    const { user } = openWorkspace()
    await user.click(button('styles'))
    expect(screen.getByText('1000 / 1000')).toBeVisible()
    expect(button('addTerm')).toBeDisabled()
    expect(localStorage.getItem('qt.glossary')).toBe(JSON.stringify(glossary))
  })

  it('previews an image locally and explains unavailable screen capture', async () => {
    const { user } = openWorkspace({ providerMode: 'managed-proxy' })
    await user.click(button('image'))
    expect(screen.getByText(label('dropImage'))).toBeVisible()
    const png = atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1TcAAAAASUVORK5CYII=',
    )
    const image = new File([Uint8Array.from(png, (ch) => ch.charCodeAt(0))], 'sample.png', {
      type: 'image/png',
    })
    await user.upload(screen.getByLabelText(label('chooseFile'), { selector: 'input' }), image)
    expect(await screen.findByRole('img', { name: image.name })).toBeVisible()
    expect(screen.getByRole('heading', { name: label('imageTitle') })).toBeVisible()
    expect(button('translateNow')).toBeEnabled()
    expect(readImage).not.toHaveBeenCalled()
    await user.click(button('screen'))
    expect(screen.getByText(label('screenHint'))).toBeVisible()
    expect(screen.queryByText('Windows ready')).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('Upgrade from 0.1.0', () => {
  it('keeps the chosen style, glossary and preferences when disabling legacy history writes', async () => {
    const custom = { ...builtInStyles[0], id: 'custom', name: 'My style', isBuiltIn: false }
    const styles = JSON.stringify([...builtInStyles, custom])
    const glossary = JSON.stringify([{ id: 'part', source: 'Part', target: 'Linh kiện' }])
    localStorage.setItem('qt.styles', styles)
    localStorage.setItem('qt.glossary', glossary)
    const { user } = openWorkspace({
      historyEnabled: true,
      defaultStyleId: custom.id,
      theme: 'dark',
      translationMode: 'quality',
    })
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(button('quality')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('combobox', { name: label('style') })).toHaveValue(custom.id)
    await user.type(source(), 'Part A')
    await user.click(button('translateNow'))
    expect(await screen.findByText(/Linh kiện A/)).toBeVisible()
    expect(localStorage.getItem('qt.styles')).toBe(styles)
    expect(localStorage.getItem('qt.glossary')).toBe(glossary)
    expect(localStorage.getItem('qt.history')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'preserves old rows without saving new content (private mode %s)',
    async (privateMode) => {
      const original = JSON.stringify([legacyItem('1')])
      localStorage.setItem('qt.history', original)
      const writes = vi.spyOn(Storage.prototype, 'setItem')
      vi.mocked(fetch)
        .mockResolvedValueOnce(health(true))
        .mockResolvedValueOnce(Response.json(proxyResult))
      const { user, unmount } = openWorkspace({
        providerMode: 'managed-proxy',
        historyEnabled: true,
        privateMode,
      })
      await user.type(source(), proxyInput)
      await user.click(button('translateNow'))
      expect(await screen.findByText(proxyResult.translation)).toBeVisible()
      expect(screen.queryByText(label('lastSuccess'))).toBeNull()
      expect(screen.getByText(/Đã nhận diện.*한국어/)).toBeVisible()
      expect(screen.queryByText(/Đã lưu vào lịch sử/)).not.toBeInTheDocument()
      for (const [key, value] of writes.mock.calls) {
        expect(key).not.toBe('qt.history')
        expect(value).not.toContain(proxyInput)
        expect(value).not.toContain(proxyResult.translation)
      }
      expect(localStorage.getItem('qt.history')).toBe(original)
      expect(JSON.parse(localStorage.getItem('qt.settings')!)).toMatchObject({
        privateMode,
        historyEnabled: false,
      })
      unmount()
      const reopened = openWorkspace()
      await reopened.user.click(button('history'))
      expect(screen.getByText('Bản cũ 1')).toBeVisible()
      expect(localStorage.getItem('qt.history')).toBe(original)
    },
  )

  it('opens old content without sending it and supports explicit deletion and clearing', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const rows = [legacyItem('1'), legacyItem('2')]
    localStorage.setItem('qt.history', JSON.stringify(rows))
    const { user } = openWorkspace({ providerMode: 'managed-proxy', historyEnabled: true })
    await user.click(button('history'))
    await user.click(screen.getByText(rows[0].sourceContent))
    expect(source()).toHaveValue(rows[0].sourceContent)
    expect(screen.getByText(rows[0].translation)).toBeVisible()
    await user.click(button('history'))
    await user.click(screen.getAllByRole('button', { name: label('delete') })[0])
    expect(JSON.parse(localStorage.getItem('qt.history')!)).toEqual([rows[1]])
    await user.click(button('clearAll'))
    expect(screen.getByText(label('noHistory'))).toBeVisible()
    expect(JSON.parse(localStorage.getItem('qt.history') ?? '[]')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })
})

it('previews profiles offline, commits only on confirmation and keeps the selection on restart', async () => {
  const { user, unmount } = openWorkspace({ providerMode: 'mock' })
  await user.click(button('settings'))
  await user.click(screen.getByRole('button', { name: /Managed Proxy/ }))
  expect(JSON.parse(localStorage.getItem('qt.settings')!).providerMode).toBe('mock')
  expect(fetch).not.toHaveBeenCalled()
  await user.click(button('chooseDefault'))
  expect(JSON.parse(localStorage.getItem('qt.settings')!).activeProfileId).toBe('builtin.proxy')
  unmount()
  const reopened = openWorkspace()
  await reopened.user.click(button('settings'))
  expect(screen.getByLabelText(label('provider'))).toHaveValue('builtin.proxy')
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps the actual default when the storage write fails', async () => {
  const { user } = openWorkspace({ providerMode: 'mock' })
  await user.click(button('settings'))
  await user.click(screen.getByRole('button', { name: /Managed Proxy/ }))
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('full')
  })
  await user.click(button('chooseDefault'))
  expect(button('chooseDefault')).toBeEnabled()
  expect(JSON.parse(localStorage.getItem('qt.settings')!).providerMode).toBe('mock')
  expect(screen.getByText(label('saveError'))).toBeVisible()
})
