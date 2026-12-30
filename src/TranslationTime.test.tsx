import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TranslationTime } from './TranslationTime'
import { clearDiagnostic, decodeOperation, snapshot } from './application/diagnostics'
import { clearChat, decodeChat } from './application/chatDiagnostics'
import { translationTiming } from './application/translationTiming'
import { t } from './i18n'

const id = 'c'.repeat(32)
const revision = 'a'.repeat(32) + '-3'
const metrics = {
  checks: 0,
  checkMs: 3,
  generationMs: 0,
  generation: false,
  status: null,
  retryAfter: null,
  modelCached: true,
  headersMs: null,
}

afterEach(() => {
  clearDiagnostic()
  clearChat(revision)
  vi.restoreAllMocks()
})

it('matches a translation to its own Gemini check and counts each step once', () => {
  vi.spyOn(performance, 'now').mockReturnValue(1600)
  decodeOperation({ metrics, receipt: { kind: 'checked', requestId: id } }, 'check', id)
  decodeOperation(
    {
      metrics: {
        ...metrics,
        checkMs: 2,
        modelCached: false,
        generation: true,
        generationMs: 1200,
        headersMs: 1130,
        status: 200,
      },
      receipt: { kind: 'translated', requestId: id, translation: 'private' },
    },
    'translate',
    id,
  )
  expect(snapshot()).toMatchObject({ checkMs: 5, headersMs: 1130, modelCached: true })
  const info = translationTiming(100, 350, 'byok', id, undefined, 220)
  expect(info).toEqual({
    totalMs: 1500,
    prepareMs: 35,
    ocrMs: 220,
    headersMs: 1130,
    remainingMs: 115,
    modelCached: true,
  })
  expect(JSON.stringify(info)).not.toContain(id)
  expect(JSON.stringify(snapshot())).not.toContain('private')
  expect(translationTiming(100, 350, 'byok', 'other').headersMs).toBeUndefined()
  expect(translationTiming(100, 350, 'mock', id).modelCached).toBeUndefined()
})

it('splits a custom request without retaining identifiers or re-counting cached text', () => {
  vi.spyOn(performance, 'now').mockReturnValue(528)
  decodeChat(
    { value: 'private', ms: 399, prepareMs: 18, headersMs: 374, attempted: true, status: 200 },
    revision,
    id,
    'translate',
  )
  const info = translationTiming(100, 120, 'chat', id, revision, 'reused')
  expect(info).toEqual({
    totalMs: 428,
    prepareMs: 38,
    headersMs: 374,
    ocrMs: 'reused',
    remainingMs: 16,
  })
  expect(translationTiming(100, 120, 'chat', id, 'other').headersMs).toBeUndefined()
  expect(translationTiming(100, 120, 'chat', 'other', revision).headersMs).toBeUndefined()
  expect(translationTiming(510, 520, 'chat', id, revision).remainingMs).toBe(8)
  expect(JSON.stringify(info)).not.toMatch(/private|aaaa|cccc/)
})

it.each([
  { headersMs: -1 },
  { headersMs: 20 },
  { headersMs: 3.7 },
  { headersMs: '5' },
  { modelCached: 1 },
])('rejects impossible Gemini timings %j', (bad) => {
  expect(() =>
    decodeOperation(
      {
        metrics: { ...metrics, ...bad, generation: true, generationMs: 10 },
        receipt: { kind: 'translated', requestId: id },
      },
      'translate',
      id,
    ),
  ).toThrow()
  expect(snapshot()).toBeNull()
})

it.each([
  { prepareMs: 2, headersMs: 18 },
  { prepareMs: 10, attempted: false },
  { headersMs: 4 },
  { prepareMs: -1 },
  { prepareMs: 0, headersMs: '7' },
])('rejects invalid chat timings %j', (bad) => {
  expect(() => decodeChat({ ms: 10, value: 'ok', ...bad }, revision, id, 'translate')).toThrow()
})

it.each(['vi', 'en'] as const)(
  'opens an accessible timing breakdown in %s and closes without sending',
  (locale) => {
    const { rerender } = render(<TranslationTime locale={locale} />)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(
      <TranslationTime
        locale={locale}
        value={{
          totalMs: 1560,
          ocrMs: 217,
          prepareMs: 14,
          headersMs: 1300,
          remainingMs: 29,
          modelCached: true,
        }}
      />,
    )
    const button = screen.getByRole('button', { name: new RegExp(t(locale, 'timeTitle')) })
    expect(button.textContent).toMatch(locale === 'vi' ? /1,56 giây/ : /1.56 s/)
    fireEvent.click(button)
    const dialog = screen.getByRole('dialog', { name: t(locale, 'timeTitle') })
    expect(within(dialog).getByText(t(locale, 'timeOcr'))).toBeVisible()
    expect(within(dialog).getByText(t(locale, 'timeFinish'))).toBeVisible()
    expect(within(dialog).getByText(t(locale, 'modelCheckReused'))).toBeVisible()
    expect(within(dialog).getByText(t(locale, 'timeToHeaders'))).toBeVisible()
    expect(within(dialog).getByText('217 ms')).toBeVisible()
    fireEvent.click(within(dialog).getByRole('button', { name: t(locale, 'closePanel') }))
    expect(screen.queryByRole('dialog')).toBeNull()
  },
)

it('marks a retry with reused OCR text and omits unavailable response stages', () => {
  render(
    <TranslationTime
      locale="vi"
      value={{ totalMs: 0, ocrMs: 'reused', prepareMs: 0, remainingMs: 0 }}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /0 ms/ }))
  expect(screen.getByText(t('vi', 'timeReused'))).toBeVisible()
  expect(screen.queryByText(t('vi', 'timeOcr'))).toBeNull()
  expect(screen.queryByText(t('vi', 'timeToHeaders'))).toBeNull()
  expect(screen.getByText(t('vi', 'generationStage'))).toBeVisible()
})
