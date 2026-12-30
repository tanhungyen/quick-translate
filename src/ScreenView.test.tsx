import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { ScreenPopup, ScreenView } from './ScreenView'
import { defaultSettings } from './data'
import { listenResult, sendAction } from './infrastructure/screen'
import { t } from './i18n'
import type { ScreenResult } from './domain/screen'
import type { ScreenControls } from './application/useScreen'

vi.mock('./infrastructure/screen', () => ({
  listenResult: vi.fn(),
  sendAction: vi.fn(async () => {}),
}))
const result: ScreenResult = {
  locale: 'vi',
  theme: 'light',
  source: 'auto',
  target: 'vi',
  provider: 'chat',
  profileName: 'Test',
  original: 'Hello OCR',
}
it('starts collapsed during capture translation, after completion and for the next crop', async () => {
  const user = userEvent.setup()
  let show!: (v: ScreenResult) => void
  vi.mocked(listenResult).mockImplementation(async (cb) => {
    show = cb
    return () => undefined
  })
  render(<ScreenPopup />)
  await waitFor(() => expect(sendAction).toHaveBeenCalledWith('ready'))
  act(() => show({ ...result, progress: 'translating' }))
  expect(screen.getByText('Hello OCR')).not.toBeVisible()
  act(() => show({ ...result, translation: 'Xin chào' }))
  expect(screen.getByText('Xin chào')).toBeVisible()
  expect(screen.getByText('Hello OCR')).not.toBeVisible()
  await user.click(screen.getByText(t('vi', 'imageSourceRead')))
  expect(screen.getByText('Hello OCR')).toBeVisible()
  expect(screen.getByRole('button', { name: t('vi', 'copySource') })).toBeEnabled()
  act(() => show({ ...result, original: undefined, progress: 'imageOcrReading' }))
  act(() => show({ ...result, original: 'Second crop', problem: 'chatTimeout' }))
  expect(screen.getByText('Second crop')).not.toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent(t('vi', 'chatTimeout'))
  act(() => show({ ...result, problem: 'screenCanceled' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(t('vi', 'screenCanceled'))
  expect(screen.getByRole('button', { name: t('vi', 'screenRetry') })).toBeEnabled()
})
it('keeps OCR collapsed when opened in the main screen workspace', async () => {
  const controls: ScreenControls = {
    active: '',
    supported: true,
    saving: false,
    register: vi.fn(),
    keyIssue: undefined,
    issue: undefined,
    selecting: false,
    start: vi.fn(),
    result: { ...result, translation: 'Xin chào' },
    cancel: vi.fn(),
    clear: vi.fn(),
    retry: vi.fn(),
    retryWith: undefined,
    failedId: undefined,
  }
  const language = vi.fn()
  const update = vi.fn()
  const onSettings = vi.fn()
  const view = render(
    <ScreenView
      settings={{ ...defaultSettings, locale: 'vi' }}
      controls={controls}
      update={update}
      onSettings={onSettings}
      onLanguage={language}
    />,
  )
  expect(screen.getByText('Xin chào')).toBeVisible()
  const toolbar = document.querySelector('.screen-toolbar')!
  expect(toolbar).toContainElement(screen.getByText(t('vi', 'screenHotkey')))
  expect(toolbar).toContainElement(screen.getByRole('group', { name: t('vi', 'screenWhere') }))
  expect(screen.queryByText(t('vi', 'screenWhere'))).not.toBeInTheDocument()
  expect(toolbar).toContainElement(screen.getByRole('combobox', { name: t('vi', 'style') }))
  expect(document.querySelector('.screen-note')).toBeNull()
  const copy = screen.getByRole('button', { name: t('vi', 'copy') })
  expect(copy).toHaveClass('pane-action')
  expect(copy.closest('.screen-output-heading')).not.toBeNull()
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  await userEvent.setup().click(copy)
  expect(write).toHaveBeenCalledWith('Xin chào')
  await userEvent.setup().click(screen.getByRole('button', { name: t('vi', 'screenMain') }))
  expect(update).toHaveBeenCalledWith({ quickPopupEnabled: false })
  await userEvent.setup().click(screen.getByRole('button', { name: t('vi', 'screenOff') }))
  expect(onSettings).toHaveBeenCalledOnce()

  expect(screen.queryByText(t('vi', 'screenCaption'))).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: t('vi', 'settings') })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: t('vi', 'screenAgain') })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: t('vi', 'findSourceLanguage') }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: t('vi', 'findTargetLanguage') }),
  ).not.toBeInTheDocument()
  await userEvent
    .setup()
    .selectOptions(screen.getByRole('combobox', { name: t('vi', 'sourceLanguage') }), 'ko')
  expect(language).toHaveBeenCalledWith('sourceLanguage', 'ko')
  expect(screen.getByText('Hello OCR')).not.toBeVisible()
  await userEvent.setup().click(screen.getByText(t('vi', 'imageSourceRead')))
  expect(screen.getByText('Hello OCR')).toBeVisible()
  view.rerender(
    <ScreenView
      settings={{ ...defaultSettings, locale: 'vi' }}
      controls={{ ...controls, result: undefined }}
      update={update}
      onSettings={onSettings}
      onLanguage={language}
    />,
  )
  await userEvent.setup().click(screen.getByRole('button', { name: t('vi', 'screenCapture') }))
  expect(controls.start).toHaveBeenCalledOnce()
})
