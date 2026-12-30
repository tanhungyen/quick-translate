import { act, renderHook, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { defaultSettings } from '../data'
import {
  desktop,
  readDesktop,
  saveDesktop,
  draftSchema,
  type DesktopHandlers,
} from '../infrastructure/desktop'
import { useDesktop } from './useDesktop'

const handlers: DesktopHandlers = {
  settings: vi.fn(),
  failed: vi.fn(),
  draft: vi.fn(),
  privacy: vi.fn(),
}
beforeEach(() => {
  localStorage.clear()
  vi.spyOn(desktop, 'subscribe').mockResolvedValue(() => {})
  vi.spyOn(desktop, 'startup').mockResolvedValue(false)
  vi.spyOn(desktop, 'sync').mockImplementation(async (p, _locale, _private, enabled) => ({
    activeShortcut: enabled ? p.quickShortcut : '',
    shortcutConflict: false,
    trayAvailable: true,
  }))
})
afterEach(() => vi.restoreAllMocks())
it('keeps first run inactive, starts without background preferences, and only queries startup', async () => {
  const { rerender } = renderHook(
    (enabled: boolean) => useDesktop(true, enabled, defaultSettings, handlers),
    { initialProps: false },
  )
  await waitFor(() =>
    expect(desktop.sync).toHaveBeenCalledWith(
      readDesktop(),
      defaultSettings.locale,
      defaultSettings.privateMode,
      false,
    ),
  )
  expect(readDesktop()).toEqual({
    quickShortcut: 'Ctrl+Alt+Q',
    quickAlwaysOnTop: false,
    closeToTray: false,
    openQuickOnLaunch: false,
  })
  expect(localStorage.length).toBe(0)
  rerender(true)
  await waitFor(() =>
    expect(desktop.sync).toHaveBeenLastCalledWith(
      readDesktop(),
      defaultSettings.locale,
      defaultSettings.privateMode,
      true,
    ),
  )
  expect(desktop.startup).toHaveBeenCalledExactlyOnceWith()
})
it('rejects conflicts without replacing a working registration, then disables it', async () => {
  const { result } = renderHook(() =>
    useDesktop(true, true, { ...defaultSettings, globalShortcut: 'Ctrl+Shift+Q' }, handlers),
  )
  await waitFor(() => expect(result.current.status?.activeShortcut).toBe('Ctrl+Alt+Q'))
  await act(() => result.current.change({ quickShortcut: 'Ctrl+Shift+Q' }))
  expect(result.current.issue).toBe('screenConflict')
  expect(desktop.sync).toHaveBeenCalledTimes(1)
  vi.mocked(desktop.sync).mockResolvedValueOnce({
    activeShortcut: 'Ctrl+Alt+Q',
    shortcutConflict: true,
    trayAvailable: true,
  })
  await act(() => result.current.change({ quickShortcut: 'Ctrl+Alt+P' }))
  expect(result.current.issue).toBe('screenConflict')
  expect(readDesktop().quickShortcut).toBe('Ctrl+Alt+Q')
  await act(() => result.current.change({ quickShortcut: '' }))
  expect(readDesktop().quickShortcut).toBe('')
})
it('updates tray privacy without sending any draft or storing extra fields', async () => {
  const { rerender } = renderHook(
    (privateMode: boolean) => useDesktop(true, true, { ...defaultSettings, privateMode }, handlers),
    { initialProps: false },
  )
  await waitFor(() => expect(desktop.sync).toHaveBeenCalled())
  rerender(true)
  await waitFor(() =>
    expect(desktop.sync).toHaveBeenLastCalledWith(
      readDesktop(),
      defaultSettings.locale,
      true,
      true,
    ),
  )
  const settings = { ...readDesktop(), source: 'sample', result: 'sample', closeToTray: true }
  expect(saveDesktop(settings)).toBe(true)
  expect(localStorage.getItem('qt.desktop.v1')).not.toContain('sample')
  expect(localStorage.getItem('qt.settings')).toBeNull()
})
it('refuses oversized or mismatched editor transfers', () => {
  const draft = { source: 'A', targetLanguage: 'vi', result: null }
  expect(draftSchema.safeParse(draft).success).toBe(true)
  expect(draftSchema.safeParse({ ...draft, source: 'a'.repeat(10001) }).success).toBe(false)
  expect(
    draftSchema.safeParse({
      ...draft,
      result: {
        translation: 'B',
        targetLanguage: 'en',
        requestId: '1',
        detectedSourceLanguage: 'ko',
        timing: { totalMs: 1 },
        warnings: [],
      },
    }).success,
  ).toBe(false)
})
