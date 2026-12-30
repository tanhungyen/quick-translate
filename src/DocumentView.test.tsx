import { vi, describe, it, expect, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DocumentView } from './DocumentView'
import { builtInStyles, defaultSettings } from './data'
import type { TextTranslationRequest } from './types'
import { t } from './i18n'
const fixture = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), send: vi.fn() }))
vi.mock('./infrastructure/documentFiles', () => ({
  readTextFile: fixture.read,
  saveTextFile: fixture.save,
}))
vi.mock('./provider', () => ({
  createTranslationProvider: () => ({ mode: 'mock', translateText: fixture.send }),
}))
const label = (key: Parameters<typeof t>[1]) => t('vi', key)
function open() {
  const user = userEvent.setup()
  render(
    <DocumentView
      context={{ settings: { ...defaultSettings }, style: builtInStyles[0], glossary: [] }}
      styles={builtInStyles}
      onUpdate={vi.fn()}
    />,
  )
  return user
}
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  fixture.read.mockResolvedValue('Hello\n\nWorld')
  fixture.save.mockResolvedValue({ saved: true })
  fixture.send.mockImplementation(async (input: TextTranslationRequest) => ({
    requestId: 'test',
    detectedSourceLanguage: 'en',
    targetLanguage: 'vi',
    translation: input.sourceContent === 'Hello' ? 'Xin chào' : 'Thế giới',
    warnings: [],
    timing: { totalMs: 1 },
  }))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
describe('document interaction', () => {
  it('keeps the main actions together and optional settings collapsed', async () => {
    const user = open()
    await user.upload(
      screen.getByLabelText(label('fileOpen')),
      new File(['x'], 'sample.txt', { type: 'text/plain' }),
    )
    await screen.findByRole('heading', { name: 'sample.txt' })
    const start = screen.getByRole('button', { name: label('fileStart') })
    expect(start.closest('.file-toolbar')).toContainElement(screen.getByText(label('fileDrop')))
    expect(screen.queryByText(label('filesHint'))).not.toBeInTheDocument()
    expect(screen.queryByText(label('fileNoHistory'))).not.toBeInTheDocument()
    expect(document.querySelector('.file-options > .file-hint:not([role])')).not.toBeInTheDocument()
    expect(screen.getByText('Hello')).not.toBeVisible()
    expect(start.parentElement).toContainElement(
      screen.getByRole('button', { name: label('fileExport') }),
    )
    expect(screen.queryByRole('button', { name: label('historyNext') })).not.toBeInTheDocument()
    expect(screen.getByLabelText(label('fileContext'))).not.toBeVisible()
    expect(screen.getByRole('button', { name: label('fileReview') })).not.toBeVisible()
    await user.click(screen.getByText(label('fileOptions')))
    await user.type(screen.getByLabelText(label('fileContext')), 'Travel notes')
    await user.click(screen.getByText(label('fileOptions')))
    await user.click(start)
    await waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(2))
    expect(fixture.send.mock.calls[0][0].style.instructions).toContain('Travel notes')
    expect(screen.getByRole('button', { name: label('fileResume') })).toBeDisabled()
    expect(screen.getByText('Xin chào')).not.toBeVisible()
    await user.click(screen.getByText(label('fileContents')))
    expect(screen.getByText('Hello')).toBeVisible()
    expect(screen.getByText('Xin chào')).toBeVisible()
    await user.click(screen.getByText(label('fileReview'), { selector: 'summary' }))
    expect(screen.getByRole('button', { name: label('fileReview') })).toBeEnabled()
  })

  it('only shows pagination for files with more than twenty segments', async () => {
    fixture.read.mockResolvedValue(
      Array.from({ length: 21 }, (_, i) => `Paragraph ${i}`).join('\n\n'),
    )
    const user = open()
    await user.upload(screen.getByLabelText(label('fileOpen')), new File(['x'], 'long.txt'))
    await user.click(await screen.findByText(label('fileContents')))
    const next = await screen.findByRole('button', { name: label('historyNext') })
    expect(next).toBeEnabled()
    await user.click(next)
    expect(screen.getByText('Paragraph 20')).toBeVisible()
    expect(next).toBeDisabled()
    expect(screen.getByRole('button', { name: label('historyPrevious') })).toBeEnabled()
  })

  it('reads locally and starts translation with one click without confirmation', async () => {
    const user = open()
    await user.upload(
      screen.getByLabelText(label('fileOpen')),
      new File(['x'], 'sample.txt', { type: 'text/plain' }),
    )
    expect(await screen.findByRole('heading', { name: 'sample.txt' })).toBeVisible()
    expect(fixture.send).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: label('fileExport') })).toBeDisabled()
    vi.mocked(window.confirm).mockReturnValue(false)
    await user.click(screen.getByRole('button', { name: label('fileStart') }))
    await waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(2))
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: label('fileExport') })).toBeEnabled(),
    )
    await user.click(screen.getByRole('button', { name: label('fileExport') }))
    expect(fixture.save).toHaveBeenCalledWith('Xin chào\n\nThế giới', 'txt', 'vi')
    expect(localStorage.getItem('qt.history')).toBeNull()
  })
  it('keeps unsupported imports local', async () => {
    fixture.read.mockResolvedValue('PDF')
    const user = open()
    await user.upload(screen.getByLabelText(label('fileOpen')), new File(['x'], 'bad.srt'))
    expect(await screen.findByRole('alert')).toHaveTextContent(label('fileInvalid'))
    expect(fixture.send).not.toHaveBeenCalled()
  })

  it('keeps a failed segment visible in the collapsed content summary', async () => {
    fixture.send.mockRejectedValue(new Error('network'))
    const user = open()
    await user.upload(screen.getByLabelText(label('fileOpen')), new File(['x'], 'sample.txt'))
    await user.click(await screen.findByRole('button', { name: label('fileStart') }))
    await waitFor(() =>
      expect(document.querySelector('.file-content > summary [role="alert"]')).toHaveTextContent(
        label('fileError'),
      ),
    )
    expect(screen.getByText('Hello')).not.toBeVisible()
    await user.click(screen.getByText(label('fileContents')))
    expect(screen.getAllByRole('button', { name: label('fileRetry') })[0]).toBeEnabled()
  })
})
