import { vi } from 'vitest'
import { builtInStyles } from '../data'
import { createTranslationProvider } from '../provider'
import type { TextTranslationRequest } from '../types'
import { testGeminiConnection } from './geminiNative'

const invoke = vi.fn<(cmd: string, args: Record<string, unknown>) => Promise<unknown>>()
const request: TextTranslationRequest = {
  inputType: 'text',
  sourceLanguage: 'auto',
  targetLanguage: 'vi',
  mode: 'fast',
  sourceContent: 'R1 fixture',
  style: builtInStyles[0],
  glossary: [],
}
const valid = (id: unknown) => ({ kind: 'checked', requestId: id, model: 'gemini-3.6-flash' })
const result = (id: unknown) => ({
  kind: 'translated',
  requestId: id,
  detectedSourceLanguage: 'ko',
  targetLanguage: 'vi',
  translation: 'R1 mẫu',
  warnings: [],
  timing: { totalMs: 75 },
})
const signal = () => new AbortController().signal
beforeEach(() => {
  invoke.mockReset()
  vi.stubGlobal('isTauri', true)
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected browser network')))
})

it('checks model metadata only, then checks again and posts exactly one minimized payload on Translate', async () => {
  invoke.mockImplementation(async (_, args) =>
    args.action === 'translate' ? result(args.id) : valid(args.id),
  )
  await expect(testGeminiConnection(signal())).resolves.toBe('geminiConnected')
  const provider = createTranslationProvider('byok')!
  const output = await provider.translateText({
    ...request,
    glossary: [{ source: 'R1', target: 'R1' }],
  })
  const [test, check, submit] = invoke.mock.calls.map(([, args]) => args)
  expect(test).toEqual({
    action: 'test',
    route: { mode: 'fast', model: 'gemini-3.6-flash' },
    id: expect.stringMatching(/^[0-9a-f]{32}$/),
  })
  expect(check).toEqual({
    action: 'check',
    route: { mode: 'fast', model: 'gemini-3.6-flash' },
    id: expect.stringMatching(/^[0-9a-f]{32}$/),
  })
  expect(check.id).not.toEqual(test.id)
  const { name, instructions, preserveFormatting } = request.style
  expect(submit).toEqual({
    action: 'translate',
    model: 'gemini-3.6-flash',
    id: check.id,
    payload: {
      ...request,
      style: { name, instructions, preserveFormatting },
      glossary: [{ source: 'R1', target: 'R1' }],
    },
  })
  expect(output.requestId).toBe(check.id)
  expect(output.translation).toBe('R1 mẫu')
  expect(invoke.mock.calls.every(([command]) => command === 'gemini_request')).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})

it.each([
  'geminiKeyRejected',
  'geminiAccessDenied',
  'geminiQuota',
  'geminiRateLimit',
  'geminiNetwork',
  'geminiCheckTimeout',
  'geminiServerTimeout',
  'geminiTimeout',
  'geminiService',
  'geminiModel',
  'geminiNoKey',
  'geminiChanged',
  'geminiVault',
  'geminiBusy',
  'geminiInvalidReply',
])('withholds source and does not retry on %s', async (code) => {
  invoke.mockRejectedValue(code)
  const provider = createTranslationProvider('byok')!
  await expect(provider.translateText(request)).rejects.toMatchObject({ code })
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(invoke.mock.calls[0][1]).toEqual({
    action: 'check',
    route: { mode: 'fast', model: 'gemini-3.6-flash' },
    id: expect.any(String),
  })
  expect(fetch).not.toHaveBeenCalled()
})

it.each([
  null,
  { configured: true },
  { kind: 'checked' },
  valid('wrong id'),
  { model: 'other' },
  { extra: 'detail' },
])('rejects a malformed readiness response %#', async (value) => {
  invoke.mockImplementation(async (_, args) =>
    value && ('model' in value || 'extra' in value) ? { ...valid(args.id), ...value } : value,
  )
  await expect(createTranslationProvider('byok')!.translateText(request)).rejects.toMatchObject({
    code: 'geminiInvalidReply',
  })
  expect(invoke).toHaveBeenCalledTimes(1)
})

it('keeps rejected bridge diagnostics out of the result and checks reply identity', async () => {
  invoke.mockRejectedValueOnce(new Error('private upstream error'))
  await expect(testGeminiConnection(signal())).resolves.toBe('geminiInvalidReply')
  for (const change of [
    { requestId: 'other' },
    { kind: 'checked' },
    { debug: 'discard' },
    { targetLanguage: 'ko' },
    { detectedSourceLanguage: 'en-US' },
    { warnings: [''] },
    { warnings: ['extra\0detail'] },
    { warnings: Array(11).fill('notice') },
    { translation: 'invalid\0text' },
    { translation: '   ' },
  ]) {
    invoke.mockImplementation(async (_, args) =>
      args.action === 'check' ? valid(args.id) : { ...result(args.id), ...change },
    )
    await expect(createTranslationProvider('byok')!.translateText(request)).rejects.toMatchObject({
      code: 'geminiInvalidReply',
    })
  }
})

it('does not blame editor input for a rejected metadata request', async () => {
  invoke.mockRejectedValue('invalidRequest')
  await expect(testGeminiConnection(signal())).resolves.toBe('geminiInvalidReply')
  expect(invoke).toHaveBeenCalledTimes(1)
})

it.each(['test', 'check', 'translate'])(
  'forwards cancellation to Rust during %s and never publishes late output',
  async (phase) => {
    let finish!: (value: unknown) => void
    const gate = new Promise<unknown>((resolve) => {
      finish = resolve
    })
    invoke.mockImplementation(async (_, args) => (args.action === phase ? gate : valid(args.id)))
    const controller = new AbortController()
    const work =
      phase === 'test'
        ? testGeminiConnection(controller.signal)
        : createTranslationProvider('byok')!.translateText(request, controller.signal)
    await vi.waitFor(() => expect(invoke.mock.calls.at(-1)?.[1].action).toBe(phase))
    const id = invoke.mock.calls.at(-1)?.[1].id
    controller.abort()
    await expect(work).rejects.toMatchObject({ name: 'AbortError' })
    expect(invoke).toHaveBeenLastCalledWith('gemini_request', { action: 'cancel', id }, undefined)
    finish(phase === 'translate' ? result(id) : valid(id))
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledTimes(phase === 'translate' ? 3 : 2)
  },
)

it('does no work for a pre-cancelled or browser-only connection check', async () => {
  await expect(testGeminiConnection(AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  vi.stubGlobal('isTauri', false)
  await expect(testGeminiConnection(signal())).resolves.toBe('geminiVault')
  expect(invoke).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('checks the identity of list and sample receipts and never accepts extra IPC fields', async () => {
  const { listModels, probeModel } = await import('./geminiNative')
  const route = { model: 'gemini-4-carbon', mode: 'quality' } as const
  const invalid = { ok: false, problem: 'geminiInvalidReply' }
  for (const bad of [
    { requestId: 'stale' },
    { models: ['gemini-4-carbon', 'gemini-4-carbon'] },
    { models: ['gemini-3-image'] },
    { models: ['not-a-model'] },
    { models: Array.from({ length: 257 }, (_, k) => 'gemini-4-' + k) },
    { description: 'private' },
  ]) {
    invoke.mockImplementationOnce(async (_, op) => ({
      kind: 'listed',
      requestId: op.id,
      models: [],
      ...bad,
    }))
    expect(await listModels(signal())).toEqual(invalid)
  }
  for (const bad of [
    { requestId: 'stale' },
    { model: 'gemini-4-neon' },
    { mode: 'fast' },
    { translation: 'private' },
  ]) {
    invoke.mockImplementationOnce(async (_, op) => ({
      kind: 'probed',
      requestId: op.id,
      ...route,
      ...bad,
    }))
    expect(await probeModel(route, signal())).toEqual(invalid)
  }
  invoke.mockImplementationOnce(async (_, op) => ({
    kind: 'listed',
    requestId: op.id,
    models: [route.model],
  }))
  expect(await listModels(signal())).toEqual({ ok: true, value: [route.model] })
  invoke.mockImplementationOnce(async (_, op) => ({ kind: 'probed', requestId: op.id, ...route }))
  expect(await probeModel(route, signal())).toEqual({ ok: true, value: route })
  expect(invoke.mock.calls.at(-1)?.[1]).toEqual({ action: 'probe', id: expect.any(String), route })
  expect(fetch).not.toHaveBeenCalled()
})
it('never calls list or sample over a browser network and rejects extra inputs', async () => {
  const { listModels, probeModel } = await import('./geminiNative')
  const bad = { model: 'gemini-4-hydrogen', mode: 'quality', payload: 'never' } as const
  expect(await probeModel(bad, signal())).toEqual({ ok: false, problem: 'geminiModel' })
  vi.stubGlobal('isTauri', false)
  expect(await listModels(signal())).toEqual({ ok: false, problem: 'geminiVault' })
  expect(await probeModel({ model: bad.model, mode: bad.mode }, signal())).toEqual({
    ok: false,
    problem: 'geminiVault',
  })
  expect(invoke).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

describe('native metrics envelope', () => {
  const metrics = {
    checks: 1,
    checkMs: 18,
    generationMs: 0,
    status: 200,
    retryAfter: null,
    generation: false,
  }
  it('preserves a validated translation result', async () => {
    invoke.mockImplementation(async (_, args) => ({
      metrics,
      receipt: args.action === 'translate' ? result(args.id) : valid(args.id),
    }))
    expect((await createTranslationProvider('byok')!.translateText(request)).translation).toBe(
      'R1 mẫu',
    )
  })
  it.each([
    { ...metrics, secret: 'sentinel' },
    { ...metrics, retryAfter: -5 },
    { ...metrics, status: 900 },
  ])('rejects unexpected diagnostic fields and bounds', async (bad) => {
    invoke.mockImplementation(async (_, args) => ({ metrics: bad, receipt: valid(args.id) }))
    expect(await testGeminiConnection(signal())).toBe('geminiInvalidReply')
  })
  it.each(['geminiRateLimit', 'geminiCheckTimeout', 'geminiAccessDenied', 'geminiQuota'])(
    'blocks a POST after failed check %s',
    async (failure) => {
      invoke.mockResolvedValue({ failure, metrics: { ...metrics, status: null } })
      await expect(createTranslationProvider('byok')!.translateText(request)).rejects.toMatchObject(
        { code: failure },
      )
      expect(invoke).toHaveBeenCalledTimes(1)
    },
  )
})
