import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { vi } from 'vitest'
import { HistoryView } from './HistoryView'
import { PrivacyView } from './PrivacyView'
import { defaultSettings } from './data'
import { t } from './i18n'
import * as history from './infrastructure/history'
import type { HistoryItem } from './types'
vi.mock('./infrastructure/history', async (original) => ({
  ...(await original<typeof import('./infrastructure/history')>()),
  historySupported: vi.fn(() => true),
  subscribeHistory: vi.fn(async () => () => {}),
  historyPort: {
    status: vi.fn(),
    query: vi.fn(),
    configure: vi.fn(),
    favorite: vi.fn(),
    remove: vi.fn(),
    export: vi.fn(),
    migrate: vi.fn(),
    lock: vi.fn(),
    unlock: vi.fn(),
    password: vi.fn(),
  },
}))
const item: HistoryItem = {
  id: 'sample',
  requestId: 'request',
  sourceContent: 'Sample original',
  translation: 'Bản dịch mẫu',
  sourceLanguage: 'en',
  detectedSourceLanguage: 'en',
  targetLanguage: 'vi',
  mode: 'fast',
  styleName: 'Natural',
  inputType: 'text',
  createdAt: '2026-12-29T05:00:00Z',
  isFavorite: false,
  warnings: [],
  timing: { totalMs: 15 },
}
const status = {
  supported: true,
  enabled: true,
  private: false,
  locked: false,
  hasPassword: false,
  retentionDays: null,
  count: 1,
} as const
const props = () => ({
  locale: 'vi' as const,
  privateMode: false,
  onOpen: vi.fn(),
  onCopy: vi.fn(),
  onCleared: vi.fn(),
})
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  vi.mocked(history.historySupported).mockReturnValue(true)
  vi.mocked(history.historyPort.status).mockResolvedValue({ ...status })
  vi.mocked(history.historyPort.query).mockResolvedValue({
    items: [item],
    total: 1,
    page: 0,
    styles: ['Natural'],
    languages: ['en', 'vi'],
  })
  vi.spyOn(window, 'confirm').mockReturnValue(false)
})
it('reads saved content without retranslating and copies only after a click', async () => {
  const p = props()
  render(<HistoryView {...p} />)
  fireEvent.click(await screen.findByText(item.sourceContent))
  expect(p.onOpen).toHaveBeenCalledWith(item)
  expect(p.onCopy).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'copy') }))
  expect(p.onCopy).toHaveBeenCalledWith(item.translation)
})
it('keeps a locked history out of the page and requires native unlock', async () => {
  vi.mocked(history.historyPort.status).mockResolvedValue({
    ...status,
    locked: true,
    hasPassword: true,
  })
  render(<HistoryView {...props()} />)
  await screen.findByText(t('vi', 'historyLocked'))
  expect(history.historyPort.query).not.toHaveBeenCalled()
  expect(screen.queryByText(item.sourceContent)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'historyUnlock') }))
  await waitFor(() => expect(history.historyPort.unlock).toHaveBeenCalledWith('vi'))
})
it('requires explicit confirmation for deletion and readable export', async () => {
  render(<HistoryView {...props()} />)
  await screen.findByText(item.sourceContent)
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'delete') }))
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'historyExport') }))
  expect(history.historyPort.remove).not.toHaveBeenCalled()
  expect(history.historyPort.export).not.toHaveBeenCalled()
  vi.mocked(window.confirm).mockReturnValue(true)
  vi.mocked(history.historyPort.export).mockResolvedValue({ cancelled: false, exported: 1 })
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'historyExport') }))
  await screen.findByText(t('vi', 'historyExported', { count: 1 }))
  expect(history.historyPort.export).toHaveBeenCalledWith(
    expect.objectContaining({ pageSize: 20 }),
    'vi',
  )
})
it('forwards filters and searches through the bounded query API', async () => {
  render(<HistoryView {...props()} />)
  await screen.findByText(item.sourceContent)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sample' } })
  await waitFor(() =>
    expect(history.historyPort.query).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'sample', page: 0, pageSize: 20 }),
    ),
  )
  fireEvent.click(screen.getByRole('checkbox', { name: t('vi', 'historyFavorites') }))
  await waitFor(() =>
    expect(history.historyPort.query).toHaveBeenCalledWith(
      expect.objectContaining({ favoritesOnly: true }),
    ),
  )
})
it('preserves malformed legacy data and requires confirmation to delete it', async () => {
  localStorage.setItem('qt.history', 'broken archive')
  render(<HistoryView {...props()} />)
  await screen.findByText(t('vi', 'historyLegacyMalformed'))
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'historyLegacyDelete') }))
  expect(localStorage.getItem('qt.history')).toBe('broken archive')
  vi.mocked(window.confirm).mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'historyLegacyDelete') }))
  expect(localStorage.getItem('qt.history')).toBeNull()
})
it('explains private mode data handling and forwards an explicit preference', () => {
  const update = vi.fn()
  render(
    <PrivacyView
      settings={defaultSettings}
      onUpdate={update}
      onHistory={vi.fn()}
      onSettings={vi.fn()}
    />,
  )
  expect(screen.getByText(t('vi', 'privacyOnline'))).toBeVisible()
  fireEvent.click(screen.getByRole('switch', { name: t('vi', 'privateMode') }))
  expect(update).toHaveBeenCalledWith({ privateMode: true })
})
it('disables new storage in private mode while retaining explicit deletion', async () => {
  render(<HistoryView {...props()} privateMode />)
  await screen.findByText(item.sourceContent)
  expect(screen.getByText(t('vi', 'historyPrivate'))).toBeVisible()
  expect(screen.getByRole('button', { name: t('vi', 'historyFavorite') })).toBeDisabled()
  vi.mocked(window.confirm).mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: t('vi', 'delete') }))
  await waitFor(() => expect(history.historyPort.remove).toHaveBeenCalledWith({ id: item.id }))
})
