import { vi } from 'vitest'
import { builtInStyles, defaultSettings } from '../data'
import { TranslationError, type TranslationProvider } from '../domain/translation'
import type { ProviderMode, TranslationResult } from '../types'
import { TranslationOrchestrator, type TranslationContext } from './translationOrchestrator'

function context(providerMode: ProviderMode = 'byok'): TranslationContext {
  return {
    settings: { ...defaultSettings, providerMode, translationMode: 'quality' },
    style: builtInStyles[0],
    glossary: [{ id: 'local', source: 'panel', target: 'bảng', note: 'private note' }],
  }
}
const result: TranslationResult = {
  requestId: 'one',
  detectedSourceLanguage: 'en',
  targetLanguage: 'vi',
  translation: 'Bảng điều khiển',
  warnings: [],
  timing: { totalMs: 1 },
}

function setup() {
  const selected = {
    mode: 'byok',
    supportsImages: true,
    translateText: vi.fn<TranslationProvider['translateText']>().mockResolvedValue(result),
    translateImage: vi
      .fn<TranslationProvider['translateImage']>()
      .mockResolvedValue({ ...result, sourceText: 'panel' }),
    healthCheck: vi
      .fn<TranslationProvider['healthCheck']>()
      .mockResolvedValue({ ok: true, message: 'configured' }),
  } satisfies TranslationProvider
  const resolve = vi.fn(() => selected)
  return { selected, resolve, engine: new TranslationOrchestrator(resolve) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('translation application boundary', () => {
  it('routes a snapshot through one provider and keeps local settings and notes out', async () => {
    const { engine, selected, resolve } = setup()
    expect(engine.isAvailable('byok')).toBe(true)
    expect(selected.healthCheck).not.toHaveBeenCalled()
    await expect(engine.healthCheck('byok')).resolves.toEqual({ ok: true, message: 'configured' })
    expect(selected.healthCheck).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(selected.translateText).not.toHaveBeenCalled()
    const input = context()
    const finished = engine.translateText(input, '  R1  2.2 kΩ\npanel  ')
    input.glossary[0].source = 'changed while working'
    expect(engine.getSnapshot().loading).toBe(true)
    await finished
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith('byok')
    expect(selected.translateText).toHaveBeenCalledWith(
      {
        inputType: 'text',
        sourceContent: '  R1  2.2 kΩ\npanel  ',
        mode: 'quality',
        sourceLanguage: 'auto',
        targetLanguage: 'vi',
        style: {
          id: 'neutral',
          name: input.style.name,
          instructions: input.style.instructions,
          preserveFormatting: true,
        },
        glossary: [{ source: 'panel', target: 'bảng' }],
      },
      expect.any(AbortSignal),
    )
    expect(engine.getSnapshot()).toEqual({
      loading: false,
      problem: null,
      output: {
        source: 'byok',
        inputType: 'text',
        value: result,
        elapsed: expect.objectContaining({ totalMs: expect.any(Number) }),
      },
    })
  })

  it('routes image data separately and blocks providers without image support', async () => {
    const { engine, selected } = setup()
    const image = new Blob(['fixture'], { type: 'image/png' })
    await engine.translateImage(context(), image)
    expect(selected.translateImage).toHaveBeenCalledWith(
      expect.objectContaining({ inputType: 'image', image }),
      expect.any(AbortSignal),
    )
    expect(engine.getSnapshot().output).toMatchObject({
      inputType: 'image',
      value: { sourceText: 'panel' },
    })
    const blocked = new TranslationOrchestrator(() => ({ ...selected, supportsImages: false }))
    await blocked.translateImage(context(), image)
    expect(blocked.getSnapshot().problem).toBe('unsupported')
    expect(selected.translateImage).toHaveBeenCalledTimes(1)
    expect(selected.translateText).not.toHaveBeenCalled()
  })

  it('refuses missing or mismatched providers without rerouting', async () => {
    const { selected } = setup()
    for (const adapter of [null, selected]) {
      const resolve = vi.fn(() => adapter)
      const engine = new TranslationOrchestrator(resolve)
      expect(engine.isAvailable('managed-proxy')).toBe(false)
      await engine.translateText(context('managed-proxy'), 'hello')
      expect(engine.getSnapshot()).toEqual({
        loading: false,
        output: null,
        problem: 'unconfigured',
        attempt: { source: 'managed-proxy' },
      })
      await expect(engine.healthCheck('managed-proxy')).resolves.toEqual({
        ok: false,
        message: 'unconfigured',
      })
      expect(resolve.mock.calls).toEqual([['managed-proxy']])
    }
    expect(selected.translateText).not.toHaveBeenCalled()
    expect(selected.healthCheck).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'])(
    'ignores a late %s from a provider that disregards abort',
    async (outcome) => {
      const { selected, engine } = setup()
      const old = deferred<TranslationResult>()
      selected.translateText.mockReturnValueOnce(old.promise)
      const first = engine.translateText(context(), 'first')
      const priorSignal = selected.translateText.mock.calls[0][1]
      const second = engine.translateText(context(), 'second')
      expect(priorSignal?.aborted).toBe(true)
      await Promise.all([first, second])
      const latest = engine.getSnapshot()
      expect(latest.output?.value).toEqual(result)
      if (outcome === 'success') old.resolve({ ...result, translation: 'stale' })
      else old.reject(new Error('late response'))
      await old.promise.catch(() => undefined)
      expect(engine.getSnapshot()).toBe(latest)
    },
  )

  it('cancels immediately and preserves a successful result until reset', async () => {
    const { engine, selected } = setup()
    const listener = vi.fn()
    const unsubscribe = engine.subscribe(listener)
    await engine.translateText(context(), 'first')
    selected.translateText.mockReturnValueOnce(new Promise(() => {}))
    const pending = engine.translateText(context(), 'first')
    expect(engine.getSnapshot()).toMatchObject({ loading: true, output: { value: result } })
    engine.cancel()
    await pending
    expect(selected.translateText.mock.calls[1][1]?.aborted).toBe(true)
    expect(engine.getSnapshot()).toMatchObject({
      loading: false,
      cancelled: true,
      problem: null,
      output: { value: result },
    })
    unsubscribe()
    listener.mockClear()
    engine.reset()
    expect(listener).not.toHaveBeenCalled()
    expect(engine.getSnapshot()).toEqual({ loading: false, problem: null, output: null })
  })

  it('isolates two editors and an independently cancelled health check', async () => {
    const { engine, selected } = setup()
    const other = new TranslationOrchestrator(() => selected)
    selected.translateText.mockReturnValueOnce(new Promise(() => {}))
    selected.healthCheck.mockReturnValueOnce(new Promise(() => {}))
    const pending = engine.translateText(context(), 'first')
    const control = new AbortController()
    const checking = engine.healthCheck('byok', control.signal)
    control.abort()
    await expect(checking).rejects.toMatchObject({ name: 'AbortError' })
    await other.translateText(context(), 'second')
    expect(engine.getSnapshot().loading).toBe(true)
    engine.reset()
    await pending
    expect(other.getSnapshot().output?.value).toEqual(result)
  })

  it('never exposes transport exception details or retries after a rejection', async () => {
    const { engine, selected } = setup()
    selected.translateText.mockImplementationOnce(() => {
      throw new Error('sensitive transport detail')
    })
    await engine.translateText(context(), 'hello')
    expect(engine.getSnapshot()).toEqual({
      loading: false,
      problem: 'unavailable',
      output: null,
      attempt: { source: 'byok' },
    })
    selected.translateText.mockRejectedValueOnce(new TranslationError('unauthorized'))
    await engine.translateText(context(), 'hello')
    expect(engine.getSnapshot().problem).toBe('unauthorized')
    expect(selected.translateText).toHaveBeenCalledTimes(2)
  })
})
