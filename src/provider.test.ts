import { vi } from 'vitest'
import { builtInStyles } from './data'
import {
  createTranslationProvider,
  GeminiDirectProvider,
  MockTranslationProvider,
  ProxyTranslationProvider,
} from './provider'
import type { TextTranslationRequest } from './types'

const text: TextTranslationRequest = {
  inputType: 'text',
  sourceLanguage: 'auto',
  targetLanguage: 'vi',
  mode: 'fast',
  sourceContent: '안녕하세요',
  style: builtInStyles[0],
  glossary: [],
}
const ready = { service: 'quick-translate-proxy', ok: true, configured: true }
const ok = {
  requestId: 'one',
  detectedSourceLanguage: 'ko',
  targetLanguage: 'vi',
  translation: 'Xin chào',
  warnings: [],
  timing: { totalMs: 8 },
}
const base = 'http://127.0.0.1:8787'
const proxy = new ProxyTranslationProvider(base)
const network = vi.fn<typeof fetch>()
beforeEach(() => {
  network.mockReset().mockRejectedValue(new TypeError('offline'))
  vi.stubGlobal('fetch', network)
})

describe('explicit provider selection', () => {
  it('never treats an unconfigured choice as Mock', () => {
    expect(createTranslationProvider('byok')).toBeNull()
    expect(createTranslationProvider('managed-proxy', '')).toBeNull()
    expect(createTranslationProvider('managed-proxy', 'http://example.invalid')).toBeNull()
    expect(createTranslationProvider('managed-proxy', base)).toBeInstanceOf(
      ProxyTranslationProvider,
    )
    expect(createTranslationProvider('mock')).toBeInstanceOf(MockTranslationProvider)
    expect(network).not.toHaveBeenCalled()
  })
  it('runs a local simulation without claiming language detection or fabricated latency', async () => {
    const mock = new MockTranslationProvider()
    const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(101).mockReturnValueOnce(103)
    const sample = await mock.translateText(text)
    clock.mockRestore()
    expect(sample.detectedSourceLanguage).toBe('auto')
    expect(sample.timing.totalMs).toBe(2)
    expect(sample.translation).toContain(text.sourceContent)
    expect(
      (await mock.translateText({ ...text, sourceContent: 'hello', targetLanguage: 'ja' }))
        .translation,
    ).not.toBe('xin chào')
    expect(
      (
        await mock.translateText({
          ...text,
          sourceContent: 'A+B',
          glossary: [{ source: 'A+B', target: '$& text' }],
        })
      ).translation,
    ).toContain('$& text')
    expect(network).not.toHaveBeenCalled()
  })
  it.each([new MockTranslationProvider(), proxy])(
    'rejects image names and pre-cancelled jobs',
    async (provider) => {
      await expect(
        // @ts-expect-error Older clients could put an image filename in a text request.
        provider.translateText({ ...text, inputType: 'image', sourceContent: 'a.png' }),
      ).rejects.toMatchObject({ code: 'invalidRequest' })
      const abort = new AbortController()
      abort.abort()
      await expect(provider.translateText(text, abort.signal)).rejects.toMatchObject({
        name: 'AbortError',
      })
      expect(network).not.toHaveBeenCalled()
    },
  )
})

describe('proxy status and text contract', () => {
  it.each([
    [429, '3', 3000],
    [503, '86400', 86400000],
    [429, '+5', undefined],
    [429, '3, 7', undefined],
    [429, '0', undefined],
    [503, '86401', undefined],
    [502, '4', undefined],
  ] as const)(
    'keeps only a safe retry time on a failed proxy check (%i / %s)',
    async (status, value, delay) => {
      vi.spyOn(Date, 'now').mockReturnValue(1000)
      network.mockResolvedValueOnce(
        new Response(null, { status, headers: { 'Retry-After': value } }),
      )
      await expect(proxy.translateText(text)).rejects.toMatchObject({
        code: status === 429 ? 'proxyRateLimit' : 'unavailable',
        retryAt: delay && delay + 1000,
      })
      expect(network).toHaveBeenCalledOnce()
    },
  )
  it('keeps a server delay after a proxy POST and never sends twice', async () => {
    network
      .mockResolvedValueOnce(Response.json(ready))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'Retry-After': '60' } }))
    await expect(proxy.translateText(text)).rejects.toMatchObject({
      code: 'unavailable',
      retryAt: expect.any(Number),
    })
    expect(network).toHaveBeenCalledTimes(2)
  })
  it.each([
    [{ ...ready, configured: false }, 'unconfigured'],
    [{ ...ready, requiresAuth: true }, 'unauthorized'],
    [{ ...ready, service: 'other' }, 'invalidResponse'],
    [{ ok: true }, 'invalidResponse'],
  ])('withholds text unless the service confirms readiness (%j)', async (status, code) => {
    network.mockResolvedValueOnce(Response.json(status))
    await expect(proxy.translateText(text)).rejects.toMatchObject({ code })
    expect(network).toHaveBeenCalledTimes(1)
    expect(network).toHaveBeenCalledWith(
      base + '/health',
      expect.objectContaining({ method: 'GET', body: undefined, redirect: 'error' }),
    )
  })
  it('checks status without sending text and accepts a valid translation only after a successful POST', async () => {
    network.mockResolvedValueOnce(Response.json(ready)).mockResolvedValueOnce(Response.json(ok))
    await expect(
      createTranslationProvider('managed-proxy', base + '/')!.translateText(text),
    ).resolves.toEqual(ok)
    expect(network).toHaveBeenCalledTimes(2)
    expect(network).toHaveBeenLastCalledWith(
      base + '/v1/translate/text',
      expect.objectContaining({ method: 'POST', credentials: 'omit', redirect: 'error' }),
    )
    const { name, instructions, preserveFormatting } = text.style
    expect(JSON.parse(String(network.mock.calls[1][1]?.body))).toEqual({
      ...text,
      style: { name, instructions, preserveFormatting },
    })
  })
  it.each([
    { ...ok, translation: ' ' },
    { ...ok, targetLanguage: 'ja' },
    { ...ok, timing: { totalMs: -2 } },
  ])('rejects an unusable result (%j)', async (result) => {
    network.mockResolvedValueOnce(Response.json(ready)).mockResolvedValueOnce(Response.json(result))
    await expect(proxy.translateText(text)).rejects.toMatchObject({ code: 'invalidResponse' })
  })
  it('stops before POST on cancellation, even with a late health response', async () => {
    const abort = new AbortController()
    network.mockResolvedValueOnce(Response.json(ready))
    const pending = proxy.translateText(text, abort.signal)
    abort.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(network).toHaveBeenCalledTimes(1)
  })

  it('does not submit text after an expired readiness check, even if fetch resolves late', async () => {
    vi.useFakeTimers()
    try {
      let finish!: (response: Response) => void
      network.mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
      )
      const job = proxy.translateText(text)
      const signal = network.mock.calls[0][1]?.signal
      await vi.advanceTimersByTimeAsync(4000)
      expect(signal?.aborted).toBe(true)
      finish(Response.json(ready))
      await expect(job).rejects.toMatchObject({ code: 'unavailable' })
      expect(network).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a proxy snapshot and drops local names, notes and unrelated properties', async () => {
    network.mockResolvedValueOnce(Response.json(ready)).mockResolvedValueOnce(Response.json(ok))
    const submitted = {
      ...text,
      style: { ...builtInStyles[0] },
      glossary: [{ id: 'local', source: 'R1', target: 'R1', note: 'local note' }],
      sourcePath: 'fixture',
      settings: { privateMode: true },
    }
    const job = proxy.translateText(submitted)
    submitted.sourceContent = 'late change'
    submitted.glossary[0].target = 'modified'
    submitted.style.name = 'modified'
    await expect(job).resolves.toEqual(ok)
    const { name, instructions, preserveFormatting } = text.style
    expect(JSON.parse(String(network.mock.calls[1][1]?.body))).toEqual({
      ...text,
      style: { name, instructions, preserveFormatting },
      glossary: [{ source: 'R1', target: 'R1' }],
    })
  })

  it('accepts 10,000 characters and 100 terms without truncating content', async () => {
    network.mockResolvedValueOnce(Response.json(ready)).mockResolvedValueOnce(Response.json(ok))
    const sourceContent = '가'.repeat(9997) + '\nR1'
    const glossary = Array.from({ length: 100 }, (_, i) => ({ source: 'R' + i, target: 'R' + i }))
    await proxy.translateText({ ...text, sourceContent, glossary })
    expect(JSON.parse(String(network.mock.calls[1][1]?.body))).toMatchObject({
      sourceContent,
      glossary,
    })
  })
})

describe('native Gemini adapter contract with an injected transport', () => {
  function native() {
    const port = {
      healthCheck: vi.fn().mockResolvedValue({ configured: true }),
      translateText: vi.fn().mockResolvedValue(ok),
    }
    const provider = createTranslationProvider('byok', base, port)!
    return { port, provider }
  }

  it('accepts a validated result via the native port with no proxy or browser network', async () => {
    const { port, provider } = native()
    expect(provider).toBeInstanceOf(GeminiDirectProvider)
    const controller = new AbortController()
    const runtimeRequest = {
      ...text,
      privateMode: true,
      unknownProperty: 'local only',
      glossary: [{ id: 'local', source: 'R1', target: 'R1', note: 'local only' }],
    }
    port.translateText.mockResolvedValueOnce({ ...ok, metadata: 'discard me' })
    const translating = provider.translateText(runtimeRequest, controller.signal)
    runtimeRequest.sourceContent = 'modified after submit'
    await expect(translating).resolves.toEqual(ok)
    expect(port.healthCheck).toHaveBeenCalledWith(controller.signal, {
      mode: 'fast',
      model: 'gemini-3.6-flash',
    })
    const { id, name, instructions, preserveFormatting } = text.style
    expect(port.translateText).toHaveBeenCalledWith(
      {
        ...text,
        style: { id, name, instructions, preserveFormatting },
        glossary: [{ source: 'R1', target: 'R1' }],
      },
      controller.signal,
    )
    expect(network).not.toHaveBeenCalled()
  })

  it.each([
    [{ configured: false }, 'unconfigured'],
    [{ configured: 'true' }, 'invalidResponse'],
    [{ configured: true, ok: false }, 'invalidResponse'],
    [{ ok: true }, 'invalidResponse'],
  ])('withholds content on native status %j', async (state, code) => {
    const { port, provider } = native()
    port.healthCheck.mockResolvedValueOnce(state)
    await expect(provider.translateText(text)).rejects.toMatchObject({ code })
    expect(port.translateText).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  })

  it('does not start a translation if the native check finishes after cancellation', async () => {
    const { port, provider } = native()
    const control = new AbortController()
    const pending = provider.translateText(text, control.signal)
    control.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(port.translateText).not.toHaveBeenCalled()
  })

  it('sanitizes invalid responses, errors and health details', async () => {
    const { port, provider } = native()
    port.translateText.mockResolvedValueOnce({ ...ok, targetLanguage: 'ko' })
    await expect(provider.translateText(text)).rejects.toMatchObject({ code: 'invalidResponse' })
    port.translateText.mockRejectedValueOnce(new Error('private request details'))
    await expect(provider.translateText(text)).rejects.toMatchObject({ message: 'unavailable' })
    port.healthCheck.mockRejectedValueOnce(new Error('private details'))
    await expect(provider.healthCheck()).resolves.toEqual({ ok: false, message: 'unavailable' })
    expect(network).not.toHaveBeenCalled()
  })

  it('rejects invalid text and unprepared or unsupported images before any I/O', async () => {
    const { port, provider } = native()
    const image = new Blob(['image fixture'], { type: 'image/png' })
    for (const adapter of [provider, proxy, new MockTranslationProvider()]) {
      for (const invalid of [
        { ...text, sourceContent: '   ' },
        { ...text, sourceContent: 'x'.repeat(10_001) },
        { ...text, targetLanguage: 'auto' },
        { ...text, sourceLanguage: 'bad input' },
        { ...text, glossary: Array(101).fill({ source: 'a', target: 'b' }) },
        { ...text, style: { ...text.style, instructions: 'x'.repeat(1501) } },
      ])
        await expect(adapter.translateText(invalid)).rejects.toMatchObject({
          code: 'invalidRequest',
        })
      expect(adapter.supportsImages).toBe(adapter === proxy)
      await expect(
        adapter.translateImage({ ...text, inputType: 'image', image }),
      ).rejects.toMatchObject({ code: adapter === proxy ? 'invalidRequest' : 'unsupported' })
      const aborted = AbortSignal.abort()
      await expect(
        adapter.translateImage({ ...text, inputType: 'image', image }, aborted),
      ).rejects.toMatchObject({ name: 'AbortError' })
      await expect(adapter.healthCheck(aborted)).rejects.toMatchObject({ name: 'AbortError' })
    }
    expect(port.healthCheck).not.toHaveBeenCalled()
    expect(port.translateText).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  })
})
