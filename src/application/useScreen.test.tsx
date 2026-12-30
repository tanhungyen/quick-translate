import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { builtInStyles, defaultSettings } from '../data'
import type { ScreenAction, ScreenPort, ScreenResult } from '../domain/screen'
import { screenPort } from '../infrastructure/screen'
import { translateRegion, type ScreenContext } from './translateRegion'
import { useScreen } from './useScreen'

vi.mock('../infrastructure/screen', () => ({ screenPort: vi.fn() }))
vi.mock('./translateRegion', () => ({ translateRegion: vi.fn() }))

const context: ScreenContext = {
  settings: { ...defaultSettings, providerMode: 'mock' },
  models: null,
  style: builtInStyles[0],
  glossary: [],
}
const blob = new Blob(['fixture'], { type: 'image/png' })
const progress: ScreenResult = {
  locale: 'vi',
  theme: 'system',
  provider: 'mock',
  source: 'en',
  target: 'vi',
  progress: 'translating',
}

function fixture(initial = context) {
  let shortcut!: () => void
  let popupAction!: (action: ScreenAction) => void
  const dispose = vi.fn()
  const port = {
    register: vi.fn(async (key: string) => key),
    select: vi.fn<ScreenPort['select']>().mockResolvedValue(blob),
    show: vi.fn<ScreenPort['show']>().mockResolvedValue(undefined),
    subscribe: vi.fn<ScreenPort['subscribe']>().mockImplementation(async (start, action) => {
      shortcut = start
      popupAction = action
      return dispose
    }),
    publish: vi.fn<ScreenPort['publish']>().mockResolvedValue(undefined),
  }
  vi.mocked(screenPort).mockReturnValue(port)
  const open = vi.fn()
  const save = vi.fn()
  const hook = renderHook(({ value }) => useScreen(value, true, open, save), {
    initialProps: { value: initial },
  })
  return {
    ...hook,
    port,
    open,
    save,
    dispose,
    shortcut: () => shortcut(),
    action: (name: ScreenAction) => popupAction(name),
  }
}

beforeEach(() => {
  vi.mocked(translateRegion).mockImplementation(async (_, __, ___, report) => {
    report({ ...progress, progress: undefined, original: 'Hello!', translation: 'Xin chào!' })
  })
})
afterEach(() => vi.resetAllMocks())

describe('screen workflow', () => {
  it('does not prepare, OCR or translate anything when the native selector returns Esc', async () => {
    const f = fixture()
    f.port.select.mockResolvedValue(null)
    await act(() => f.result.current.start())
    expect(f.port.select).toHaveBeenCalledWith('vi', true)
    expect(translateRegion).not.toHaveBeenCalled()
    expect(f.port.show).not.toHaveBeenCalled()
    expect(f.result.current.result).toBeUndefined()
  })

  it('keeps the registered key on a conflict and saves only a successful change', async () => {
    const f = fixture()
    await waitFor(() => expect(f.result.current.active).toBe('Ctrl+Shift+Q'))
    f.port.register.mockRejectedValueOnce('screenConflict')
    await act(() => f.result.current.register('Ctrl+Alt+7'))
    expect(f.result.current.keyIssue).toBe('screenConflict')
    expect(f.result.current.active).toBe('Ctrl+Shift+Q')
    expect(f.save).not.toHaveBeenCalled()
    await act(() => f.result.current.register(''))
    expect(f.result.current.active).toBe('')
    expect(f.result.current.keyIssue).toBeUndefined()
    expect(f.save).toHaveBeenCalledExactlyOnceWith('')
  })

  it('registers an explicit disabled shortcut when mounted', async () => {
    const f = fixture({ ...context, settings: { ...context.settings, globalShortcut: '' } })
    await waitFor(() => expect(f.result.current.saving).toBe(false))
    expect(f.port.register.mock.calls).toEqual([['']])
  })

  it('moves a popup result to the main page without translating twice or clearing it on destroy', async () => {
    const f = fixture()
    await act(async () => f.shortcut())
    expect(f.port.select).toHaveBeenCalledWith('vi', false)
    expect(f.port.show).toHaveBeenCalledWith('popup')
    expect(f.port.publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ translation: 'Xin chào!' }),
    )
    await act(async () => f.action('open'))
    await act(async () => f.action('closed'))
    expect(f.open).toHaveBeenCalledOnce()
    expect(f.port.show).toHaveBeenLastCalledWith('main')
    expect(f.result.current.result?.translation).toBe('Xin chào!')
    expect(translateRegion).toHaveBeenCalledOnce()
  })

  it('waits for an explicit retry after a timeout and ignores a second click while pending', async () => {
    vi.mocked(translateRegion).mockImplementationOnce(async (_, __, ___, report) => {
      report({
        ...progress,
        source: context.settings.sourceLanguage,
        progress: undefined,
        problem: 'geminiTimeout',
        original: 'Hello!',
        preview: 'crop',
      })
    })
    const f = fixture()
    await act(async () => f.shortcut())
    await act(async () => f.action('ready'))
    expect(f.result.current.result?.problem).toBe('geminiTimeout')
    expect(translateRegion).toHaveBeenCalledOnce()
    await act(async () => {
      f.action('retry')
      f.action('retry')
    })
    expect(f.port.select).toHaveBeenCalledOnce()
    expect(translateRegion).toHaveBeenCalledTimes(2)
    expect(vi.mocked(translateRegion).mock.calls[1][0]).toBe(blob)
    expect(vi.mocked(translateRegion).mock.calls[1][4]).toMatchObject({
      original: 'Hello!',
      preview: 'crop',
    })
    expect(f.result.current.result?.translation).toBe('Xin chào!')
  })

  it('restricts a one-time reroute to the confirmed crop, keeps the default, and refuses stale retries', async () => {
    const other = {
      id: 'b'.repeat(32),
      revision: 'c'.repeat(32) + '-1',
      configured: false,
      config: { name: 'Home', base: 'https://home.example.org/v1', model: 'm', quality: '' },
    }
    const settings = {
      ...context.settings,
      providerMode: 'managed-proxy' as const,
      quickPopupEnabled: false,
    }
    const failed = {
      ...progress,
      provider: settings.providerMode,
      source: settings.sourceLanguage,
      progress: undefined,
      problem: 'unavailable' as const,
      original: 'Hello!',
      preview: 'crop',
    }
    vi.mocked(translateRegion).mockImplementation(async (_, __, ___, report) => {
      report({ ...failed })
    })
    const f = fixture({ ...context, settings })
    await act(async () => f.shortcut())
    const retry = f.result.current.retryWith!
    const destination = { profile: other, providerMode: settings.providerMode }
    await act(async () => {
      retry(destination)
      retry(destination)
    })
    expect(translateRegion).toHaveBeenCalledTimes(2)
    expect(vi.mocked(translateRegion).mock.calls[1][1]).toMatchObject({
      profile: other,
      settings: { customId: other.id },
    })
    expect(vi.mocked(translateRegion).mock.calls[1][4]).toMatchObject({
      original: 'Hello!',
      preview: 'crop',
    })
    expect(f.result.current.failedId).toBe(other.id)
    await act(async () => f.result.current.retry())
    expect(vi.mocked(translateRegion).mock.calls[2][1].settings.customId).toBeUndefined()
    expect(f.port.select).toHaveBeenCalledOnce()
    const old = f.result.current.retryWith!
    f.port.select.mockResolvedValueOnce(new Blob(['second crop']))
    await act(async () => f.shortcut())
    expect(vi.mocked(translateRegion).mock.calls[3][4]).toBeUndefined()
    await act(async () => old(destination))
    expect(translateRegion).toHaveBeenCalledTimes(4)
    f.rerender({ value: { ...context, settings: { ...settings, sourceLanguage: 'ja' } } })
    expect(f.result.current.retryWith).toBeUndefined()
    f.rerender({
      value: { ...context, settings: { ...settings, customId: other.id }, profile: other },
    })
    expect(f.result.current.result).toBeUndefined()
    await act(async () => f.result.current.retry())
    expect(translateRegion).toHaveBeenCalledTimes(4)
  })

  it('drops a selection made with stale provider or language settings', async () => {
    const f = fixture()
    let finish!: (value: Blob) => void
    f.port.select.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    await act(async () => f.shortcut())
    expect(f.result.current.selecting).toBe(true)
    f.rerender({ value: { ...context, settings: { ...context.settings, providerMode: 'byok' } } })
    await act(async () => finish(blob))
    expect(f.result.current.selecting).toBe(false)
    expect(f.port.show).not.toHaveBeenCalled()
    expect(translateRegion).not.toHaveBeenCalled()
  })

  it('keeps a displayed result on Esc during a new selection', async () => {
    const f = fixture()
    await act(async () => f.shortcut())
    f.port.select.mockResolvedValue(null)
    await act(async () => f.shortcut())
    expect(f.result.current.result?.translation).toBe('Xin chào!')
    expect(translateRegion).toHaveBeenCalledOnce()
  })

  it('aborts an in-progress task from the popup and clears the retained crop on close', async () => {
    let signal!: AbortSignal
    vi.mocked(translateRegion).mockImplementation(async (_, __, active, report) => {
      signal = active
      report(progress)
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      )
    })
    const f = fixture()
    await act(async () => f.shortcut())
    expect(signal.aborted).toBe(false)
    await act(async () => f.action('cancel'))
    expect(signal.aborted).toBe(true)
    expect(f.result.current.result?.problem).toBe('screenCanceled')
    await act(async () => f.action('close'))
    expect(f.port.show).toHaveBeenLastCalledWith('dismiss')
    expect(f.result.current.result).toBeUndefined()
    await act(async () => f.result.current.retry())
    expect(translateRegion).toHaveBeenCalledOnce()
    f.unmount()
    expect(f.dispose).toHaveBeenCalledOnce()
  })
})
