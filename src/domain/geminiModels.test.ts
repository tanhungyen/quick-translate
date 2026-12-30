import { vi } from 'vitest'
import { storage } from '../storage'
import {
  defaultModels,
  modelId,
  modelName,
  modelOptions,
  modelRoute,
  modelSelection,
  sameModels,
  slots,
  supportsSlot,
} from './geminiModels'

beforeEach(() => localStorage.clear())
const chosen = {
  ...defaultModels,
  fastModel: 'gemini-3.5-flash-lite',
  qualityModel: 'gemini-3.8-flash',
} as const
it('keeps the existing model on upgrade and leaves the old preferences byte-for-byte unchanged', async () => {
  const old = '{ "theme": "dark" }'
  localStorage.setItem('qt.settings', old)
  expect(storage.models()).toEqual(defaultModels)
  expect(storage.models()?.fastModel).toBe('gemini-3.6-flash')
  expect(localStorage.length).toBe(1)
  expect(await storage.saveModels(chosen, defaultModels)).toBe('saved')
  expect(storage.models()).toEqual(chosen)
  expect(localStorage.getItem('qt.settings')).toBe(old)
  expect(modelRoute(chosen, 'fast')).toEqual({ mode: 'fast', model: chosen.fastModel })
  expect(modelRoute(chosen, 'quality')).toEqual({ mode: 'quality', model: chosen.qualityModel })
  expect(await storage.saveModels(defaultModels, defaultModels)).toBe('changed')
  expect(storage.models()).toEqual(chosen)
  expect(sameModels(null, chosen)).toBe(false)
})
it('accepts only documented catalog IDs with compatible capabilities', async () => {
  expect(modelOptions).toHaveLength(3)
  for (const id of modelOptions) {
    expect(modelName(id)).toMatch(/^Gemini /)
    expect(slots.every((slot) => supportsSlot(id, slot))).toBe(true)
  }
  for (const id of [
    '__proto__',
    'constructor',
    '',
    null,
    'gemini-3.6-flash/',
    'models/gemini-3.6-flash',
    'gemini-3.6-flash:generateContent',
    'gemini-3.6-flash\n',
    'unknown',
  ]) {
    expect(modelId.safeParse(id).success).toBe(false)
    for (const slot of slots)
      expect(modelSelection.safeParse({ ...chosen, [slot]: id }).success).toBe(false)
  }
  expect(await storage.saveModels({ ...chosen, ...{ extra: 'bad' } }, defaultModels)).toBe('failed')
  expect(localStorage.length).toBe(0)
})
it.each(['broken', 'null', '{}', JSON.stringify({ ...chosen, imageModel: 'retired' })])(
  'keeps unsupported selections blocked and recoverable %#',
  async (raw) => {
    localStorage.setItem('qt.geminiModels', raw)
    expect(storage.models()).toBeNull()
    expect(localStorage.getItem('qt.geminiModels')).toBe(raw)
    expect(await storage.saveModels(defaultModels, null)).toBe('saved')
    expect(storage.models()).toEqual(defaultModels)
  },
)
it('keeps previous assignments if writing fails and never silently switches when reads fail', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('quota')
  })
  expect(await storage.saveModels(chosen, defaultModels)).toBe('failed')
  expect(storage.models()).toEqual(defaultModels)
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw Error('denied')
  })
  expect(storage.models()).toBeNull()
  expect(await storage.saveModels(chosen, null)).toBe('failed')
})

it.each(['busy', 'cancelled', 'stale', 'denied', 'success'])(
  'protects a concurrent model write when the lock is %s',
  async (scenario) => {
    const controller = new AbortController()
    const request = vi.fn(
      async (_name: string, _options: LockOptions, commit: (lock: object | null) => string) => {
        if (scenario === 'denied') throw new Error('Unavailable')
        if (scenario === 'cancelled') controller.abort()
        if (scenario === 'stale')
          localStorage.setItem(
            'qt.geminiModels',
            JSON.stringify({ ...chosen, fastModel: defaultModels.fastModel }),
          )
        return commit(scenario === 'busy' ? null : {})
      },
    )
    vi.stubGlobal('navigator', { locks: { request } })
    const outcome = await storage.saveModels(chosen, defaultModels, controller.signal)
    expect(request).toHaveBeenCalledExactlyOnceWith(
      'qt.geminiModels',
      { ifAvailable: true },
      expect.any(Function),
    )
    if (scenario === 'stale') {
      expect(outcome).toBe('changed')
      expect(storage.models()).toEqual({ ...chosen, fastModel: defaultModels.fastModel })
    } else if (scenario === 'success') {
      expect(outcome).toBe('saved')
      expect(storage.models()).toEqual(chosen)
    } else {
      expect(outcome).toBe('failed')
      expect(localStorage.getItem('qt.geminiModels')).toBeNull()
    }
  },
)

it('keeps the alpha.6 selection usable after choosing a newly listed text model', async () => {
  const original = JSON.stringify(chosen)
  localStorage.setItem('qt.geminiModels', original)
  const upgraded = { ...chosen, fastModel: 'gemini-helium', qualityModel: 'gemini-4-neon' } as const
  expect(await storage.saveModels(upgraded, chosen)).toBe('saved')
  expect(storage.models()).toEqual(upgraded)
  expect(localStorage.getItem('qt.geminiModels')).toBe(original)
  expect(modelSelection.safeParse({ ...upgraded, imageModel: 'gemini-4-hydrogen' }).success).toBe(
    true,
  )
  expect(modelSelection.safeParse({ ...upgraded, imageModel: 'gemini-5-example' }).success).toBe(
    false,
  )
  expect(modelSelection.safeParse({ ...upgraded, fastModel: 'gemini-5-example' }).success).toBe(
    true,
  )
  expect(modelName('gemini-4-neon')).toBe('Gemini 4 Neon')
})
it.each([
  'gemini-2.5-flash',
  'gemini-4-argon',
  'gemini-4-live',
  'gemini-3.8-flash-tts',
  'gemini-4-voice',
  'gemini-4-image',
  'gemini-4-embedding',
  'gemini-4-audio',
  'gemini-4-transcribe',
  'gemini-4-a/..',
  'gemini-4-X',
  'gemini-4--text',
  'gemini-' + 'a'.repeat(61),
])('rejects unsuitable or unsafe dynamic ID %s', (id) => {
  expect(modelId.safeParse(id).success).toBe(false)
})
