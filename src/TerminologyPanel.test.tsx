import { vi, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TerminologyPanel } from './TerminologyPanel'
import { StyleModal } from './StylesView'
import { builtInStyles } from './data'
import { t } from './i18n'
const label = (key: Parameters<typeof t>[1]) => t('vi', key)
it('edits locally and prevents duplicate terminology from replacing the saved list', async () => {
  const user = userEvent.setup(),
    save = vi.fn(),
    terms = [{ id: 'one', source: 'API', target: 'API' }]
  render(<TerminologyPanel locale="vi" terms={terms} onChange={save} />)
  await user.click(screen.getByRole('button', { name: label('addTerm') }))
  const sources = screen.getAllByRole('textbox', { name: label('sourceTerm') }),
    targets = screen.getAllByRole('textbox', { name: label('targetTerm') })
  await user.type(sources[1], 'api')
  await user.type(targets[1], 'giao diện')
  expect(save).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: label('save') }))
  expect(screen.getByRole('alert')).toHaveTextContent(label('rulesConflict'))
  expect(save).not.toHaveBeenCalled()
  await user.clear(sources[1])
  await user.type(sources[1], 'SDK')
  await user.click(screen.getByRole('button', { name: label('save') }))
  expect(save).toHaveBeenCalledWith(
    expect.arrayContaining([expect.objectContaining({ source: 'SDK' })]),
  )
  expect(terms).toEqual([{ id: 'one', source: 'API', target: 'API' }])
})
it('saves advanced style rules and previews them without making translation requests', async () => {
  const user = userEvent.setup(),
    save = vi.fn()
  render(
    <StyleModal
      locale="vi"
      initial={{ ...builtInStyles[0], isBuiltIn: false }}
      onClose={vi.fn()}
      onSave={save}
    />,
  )
  await user.type(screen.getByRole('textbox', { name: label('styleAddress') }), 'anh/em')
  await user.click(screen.getByText(label('stylePreview')))
  expect(screen.getByText(/Additional translation preferences/)).toHaveTextContent('anh/em')
  await user.click(screen.getByRole('button', { name: label('save') }))
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ rules: { address: 'anh/em' } }))
})
