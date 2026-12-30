import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { GoogleGenAI } from '@google/genai'
import {
  imageRequest,
  parseOutput,
  resolveModel,
  translateImage,
  translateText,
  textRequest,
} from './dist/translation.js'

const { Response, AbortController } = globalThis
const service = {
  GEMINI_FAST_MODEL: 'gemini-3.5-flash-lite',
  GEMINI_QUALITY_MODEL: 'gemini-3.8-flash',
  GEMINI_IMAGE_MODEL: 'gemini-3.6-flash',
}
const request = {
  inputType: 'text',
  sourceLanguage: 'auto',
  targetLanguage: 'vi',
  mode: 'fast',
  sourceContent: 'R1 5 kΩ',
  style: { name: 'Test', instructions: 'Keep R1', preserveFormatting: true },
  glossary: [{ source: 'R1', target: 'R1' }],
}
const content = {
  detectedSourceLanguage: 'ko',
  targetLanguage: 'vi',
  translation: 'Mẫu R1 5 kΩ',
  warnings: [{ code: 'terminology', message: 'R1' }],
}
const reply = (value = content) => ({
  candidates: [
    { finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify(value) }] } },
  ],
})

test('checks normalized JPEG, forwards only intended fields and accepts a textless image', async (t) => {
  const jpeg = Buffer.from([255, 216, 255, 192, 0, 8, 8, 0, 8, 0, 16, 3, 255, 217]).toString(
    'base64',
  )
  const options = { ...request }
  delete options.sourceContent
  const image = imageRequest.parse({ ...options, inputType: 'image', jpeg })
  for (const bad of [
    { jpeg: 'AAAA' },
    { fileName: 'private.jpg' },
    { jpeg: 'eA===' },
    { glossary: [{ source: 'a', target: 'b', note: 'private' }] },
  ])
    assert.equal(imageRequest.safeParse({ ...image, ...bad }).success, false)
  const events = []
  const api = new GoogleGenAI({ apiKey: 'z'.repeat(25), vertexai: false })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(
      String(url),
      /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash/,
    )
    events.push(init.method)
    if (init.method === 'GET')
      return Response.json({
        name: 'models/gemini-3.6-flash',
        supportedGenerationMethods: ['generateContent'],
      })
    const data = JSON.parse(init.body)
    assert.equal(data.store, false)
    assert.deepEqual(data.contents[0].parts[1].inlineData, { data: jpeg, mimeType: 'image/jpeg' })
    assert.equal(JSON.parse(data.contents[0].parts[0].text).sourceContent, undefined)
    assert.ok(data.generationConfig.responseJsonSchema.required.includes('sourceText'))
    return Response.json(
      reply({
        sourceText: '',
        translation: '',
        targetLanguage: 'vi',
        detectedSourceLanguage: 'auto',
        warnings: [],
      }),
    )
  })
  assert.deepEqual(await translateImage(api.models, image, new AbortController().signal, service), {
    sourceText: '',
    translation: '',
    targetLanguage: 'vi',
    detectedSourceLanguage: 'auto',
    warnings: [],
  })
  assert.deepEqual(events, ['GET', 'POST'])
})

test('server routes use the server catalog independently of the client', () => {
  for (const [mode, id] of [
    ['fast', service.GEMINI_FAST_MODEL],
    ['quality', service.GEMINI_QUALITY_MODEL],
    ['image', service.GEMINI_IMAGE_MODEL],
  ]) {
    assert.equal(resolveModel(mode, service), id)
    assert.equal(resolveModel(mode, {}), 'gemini-3.6-flash')
    for (const invalid of [
      'unknown',
      'models/gemini-3.6-flash',
      '__proto__',
      'constructor',
      'gemini-3.6-flash/extra',
      '',
    ]) {
      assert.equal(
        resolveModel(mode, { ['GEMINI_' + mode.toUpperCase() + '_MODEL']: invalid }),
        null,
      )
    }
  }
  for (const bad of [
    { model: 'gemini-3.8-flash' },
    { inputType: 'image' },
    { sourceContent: ' ' },
    { sourceContent: 'x'.repeat(10001) },
    { targetLanguage: 'auto' },
    { style: { ...request.style, notes: 'private' } },
    { glossary: [{ source: 'R1', target: 'R1', note: 'private' }] },
  ])
    assert.equal(textRequest.safeParse({ ...request, ...bad }).success, false)
})

for (const mode of ['fast', 'quality'])
  test(
    'Google SDK ' + mode + ' checks exact metadata then submits bounded structured data',
    async (t) => {
      const model = resolveModel(mode, service)
      const events = []
      const synthetic = 'z'.repeat(25)
      const api = new GoogleGenAI({ apiKey: synthetic, vertexai: false })
      t.mock.method(globalThis, 'fetch', async (url, init) => {
        const target = new globalThis.URL(url)
        assert.equal(target.origin, 'https://generativelanguage.googleapis.com')
        const read = init.method === 'GET'
        assert.equal(target.pathname, '/v1beta/models/' + model + (read ? '' : ':generateContent'))
        assert.equal(target.search, '')
        assert.ok(new globalThis.Headers(init.headers).get('x-goog-api-key') === synthetic)
        events.push(init.method)
        if (read) {
          assert.ok(!init.body)
          return Response.json({
            name: 'models/' + model,
            supportedGenerationMethods: ['generateContent'],
          })
        }
        assert.equal(init.method, 'POST')
        const body = JSON.parse(init.body),
          cfg = body.generationConfig
        assert.ok(!init.body.includes(synthetic))
        assert.equal(body.store, false)
        assert.equal(cfg.responseMimeType, 'application/json')
        assert.equal(cfg.thinkingConfig.thinkingLevel, mode === 'fast' ? 'MINIMAL' : 'MEDIUM')
        assert.deepEqual(cfg.responseJsonSchema.properties.targetLanguage.enum, ['vi'])
        assert.deepEqual(cfg.responseJsonSchema.properties.warnings.items.required, [
          'code',
          'message',
        ])
        assert.equal(body.tools, undefined)
        assert.equal(body.contents.length, 1)
        const sys = body.systemInstruction.parts[0].text
        assert.equal(sys.includes('R1'), false)
        assert.equal(sys.includes('review the translation'), mode === 'quality')
        const data = JSON.parse(body.contents[0].parts[0].text)
        assert.deepEqual(Object.keys(data).sort(), [
          'glossary',
          'sourceContent',
          'sourceLanguage',
          'style',
          'targetLanguage',
        ])
        assert.equal(data.sourceContent, request.sourceContent)
        return Response.json(reply())
      })
      const result = await translateText(
        api.models,
        { ...request, mode },
        new AbortController().signal,
        service,
      )
      assert.deepEqual(result, { ...content, warnings: ['R1'] })
      assert.deepEqual(events, ['GET', 'POST'])
    },
  )

test('abort, inactive models and missing generation support never transmit source text', async () => {
  for (const behavior of [
    'abort',
    'wrong',
    'missing',
    'retired',
    'unavailable',
    'empty-limit',
    'no-thinking',
    'invalid-thinking',
  ]) {
    const ctl = new AbortController()
    let posts = 0,
      checks = 0
    const models = {
      get: async () => {
        checks++
        if (behavior === 'abort') ctl.abort()
        if (behavior === 'unavailable') throw new Error('offline')
        return {
          name: behavior === 'wrong' ? 'other' : 'models/' + service.GEMINI_FAST_MODEL,
          supportedActions: behavior === 'missing' ? [] : ['generateContent'],
          inputTokenLimit: behavior === 'empty-limit' ? 0 : 1000,
          thinking:
            behavior === 'no-thinking' ? false : behavior === 'invalid-thinking' ? 'false' : true,
        }
      },
      generateContent: async () => {
        posts++
        return reply()
      },
    }
    await assert.rejects(
      translateText(
        models,
        request,
        ctl.signal,
        behavior === 'retired' ? { GEMINI_FAST_MODEL: 'retired' } : service,
      ),
    )
    assert.equal(posts, 0)
    assert.equal(checks, behavior === 'retired' ? 0 : 1)
  }
})

test('a late response after cancellation is discarded and a server key is never echoed', async () => {
  const marker = 'z'.repeat(25)
  const configured = { ...service, GEMINI_API_KEY: ' ' + marker + ' ' }
  for (const scenario of ['cancel', 'input', 'translation', 'warning']) {
    const controller = new AbortController()
    let calls = 0
    const models = {
      get: async () => ({
        name: 'models/' + service.GEMINI_FAST_MODEL,
        supportedActions: ['generateContent'],
      }),
      generateContent: async ({ config }) => {
        calls++
        assert.equal(config.abortSignal, controller.signal)
        if (scenario === 'cancel') controller.abort()
        if (scenario === 'translation') return reply({ ...content, translation: marker })
        if (scenario === 'warning')
          return reply({ ...content, warnings: [{ code: 'other', message: marker }] })
        return reply()
      },
    }
    const input = scenario === 'input' ? { ...request, sourceContent: marker } : request
    await assert.rejects(
      translateText(models, input, controller.signal, configured),
      scenario === 'cancel' ? { name: 'AbortError' } : { message: 'INVALID_RESPONSE' },
    )
    assert.equal(calls, scenario === 'input' ? 0 : 1)
  }
})

test('only a complete structured result is usable, uncertainty is explicit and thoughts are private', () => {
  const ok = reply()
  ok.candidates[0].content.parts.unshift({ thought: true, text: 'ignored' })
  assert.deepEqual(parseOutput(ok, 'vi'), { ...content, warnings: ['R1'] })
  const uncertain = reply({
    ...content,
    warnings: [{ code: 'uncertain_source', message: 'Review' }],
  })
  assert.equal(parseOutput(uncertain, 'vi').detectedSourceLanguage, 'auto')
  for (const change of [
    { translation: '' },
    { targetLanguage: 'ko' },
    { translation: 'bad\0' },
    { warnings: ['invalid'] },
    { warnings: [{ code: 'bad', message: 'x' }] },
    { detectedSourceLanguage: 'bad input' },
    { warnings: Array(11).fill(content.warnings[0]) },
    { extra: 'x' },
  ])
    assert.throws(() => parseOutput(reply({ ...content, ...change }), 'vi'))
  for (const input of [
    {},
    { error: {} },
    { ...reply(), promptFeedback: { blockReason: 'SAFETY' } },
    { candidates: [...reply().candidates, ...reply().candidates] },
    { candidates: [{ ...reply().candidates[0], finishReason: 'MAX_TOKENS' }] },
    {
      candidates: [
        {
          finishReason: 'STOP',
          content: { role: 'model', parts: [{ text: JSON.stringify(content), functionCall: {} }] },
        },
      ],
    },
  ])
    assert.throws(() => parseOutput(input, 'vi'))
})
