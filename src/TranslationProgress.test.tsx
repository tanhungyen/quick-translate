import { act, render, screen } from '@testing-library/react'
import { afterEach, it, vi } from 'vitest'
import { t } from './i18n'
import { TranslationProgress, RetryCountdown } from './TranslationProgress'

afterEach(() => {
  vi.useRealTimers()
})

it('tells Gemini users that a long request is still running', () => {
  vi.useFakeTimers()
  render(<TranslationProgress locale="vi" gemini />)
  expect(screen.getByText(t('vi', 'translating'))).toBeVisible()
  act(() => {
    vi.advanceTimersByTime(12_000)
  })
  expect(screen.getByText(t('vi', 'geminiWaiting'))).toBeVisible()
})

it('shows elapsed time only when a service takes longer, then stops on unmount', () => {
  vi.useFakeTimers()
  const { unmount } = render(<TranslationProgress locale="en" gemini={false} />)
  act(() => vi.advanceTimersByTime(11_999))
  expect(screen.getByText(t('en', 'translating'))).toBeVisible()
  act(() => vi.advanceTimersByTime(2_001))
  expect(screen.getByText(t('en', 'waitingSeconds', { count: 14 }))).toBeVisible()
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('counts down from the response time, expires without sending, and resets on another receipt', () => {
  vi.useFakeTimers()
  const retryAt = Date.now() + 3_000
  const { rerender, unmount } = render(<RetryCountdown locale="vi" retryAt={retryAt} />)
  expect(screen.getByText(t('vi', 'waitBeforeRetry', { count: 3 }))).toBeVisible()
  act(() => vi.advanceTimersByTime(2_000))
  expect(screen.getByText(t('vi', 'waitBeforeRetry', { count: 1 }))).toBeVisible()
  act(() => vi.advanceTimersByTime(1_000))
  expect(screen.getByText(t('vi', 'retryReady'))).toBeVisible()
  expect(vi.getTimerCount()).toBe(0)
  rerender(<RetryCountdown locale="en" retryAt={Date.now() + 10_000} />)
  expect(screen.getByText(t('en', 'waitBeforeRetry', { count: 10 }))).toBeVisible()
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})
