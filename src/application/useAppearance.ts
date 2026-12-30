import { useEffect } from 'react'
import type { Locale, Theme } from '../types'

export function useAppearance(theme: Theme, locale: Locale) {
  useEffect(() => {
    document.documentElement.lang = locale
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
    }
    apply()
    if (theme !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme, locale])
}
