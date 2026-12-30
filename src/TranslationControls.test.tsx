import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { TranslationControls } from './TranslationControls'
import { builtInStyles, defaultSettings } from './data'
import { t } from './i18n'

it('shares mode and style changes and prevents changes while locked', async () => {
  const user = userEvent.setup()
  const onUpdate = vi.fn()
  const props = {
    settings: { ...defaultSettings, locale: 'vi' as const },
    styles: builtInStyles,
    onUpdate,
  }
  const view = render(<TranslationControls {...props} />)
  expect(screen.getByRole('button', { name: t('vi', 'fast') })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await user.click(screen.getByRole('button', { name: t('vi', 'quality') }))
  expect(onUpdate).toHaveBeenLastCalledWith({ translationMode: 'quality' })
  await user.selectOptions(
    screen.getByRole('combobox', { name: t('vi', 'style') }),
    builtInStyles[1].id,
  )
  expect(onUpdate).toHaveBeenLastCalledWith({ defaultStyleId: builtInStyles[1].id })
  onUpdate.mockClear()
  view.rerender(<TranslationControls {...props} disabled />)
  expect(screen.getByRole('combobox')).toBeDisabled()
  await user.click(screen.getByRole('button', { name: t('vi', 'quality') }))
  expect(onUpdate).not.toHaveBeenCalled()
})
