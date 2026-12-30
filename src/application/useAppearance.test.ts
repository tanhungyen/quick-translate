import { act, renderHook } from '@testing-library/react'
import { vi } from 'vitest'
import { useAppearance } from './useAppearance'
import type { Theme } from '../types'

it('follows Windows changes only in system mode and removes the listener on exit', () => {
  const media = Object.assign(new EventTarget(), { matches: true })
  const remove = vi.spyOn(media, 'removeEventListener')
  vi.spyOn(window, 'matchMedia').mockReturnValue(media as MediaQueryList)
  const { rerender, unmount } = renderHook(
    ({ theme, locale }: { theme: Theme; locale: 'vi' | 'en' }) => useAppearance(theme, locale),
    { initialProps: { theme: 'system' as Theme, locale: 'vi' as 'vi' | 'en' } },
  )
  expect(document.documentElement.dataset.theme).toBe('dark')
  act(() => {
    media.matches = false
    media.dispatchEvent(new Event('change'))
  })
  expect(document.documentElement.dataset.theme).toBe('light')
  rerender({ theme: 'dark', locale: 'en' })
  expect(remove).toHaveBeenCalledOnce()
  expect(document.documentElement.lang).toBe('en')
  act(() => media.dispatchEvent(new Event('change')))
  expect(document.documentElement.dataset.theme).toBe('dark')
  rerender({ theme: 'system', locale: 'vi' })
  unmount()
  expect(remove).toHaveBeenCalledTimes(2)
})
