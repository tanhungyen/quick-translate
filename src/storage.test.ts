import { vi } from 'vitest'
import { storage } from './storage'

const first = {
  id: 'a',
  createdAt: '2026-08-06T01:02:03Z',
  sourceContent: 'hello',
  translation: 'xin chào',
  sourceLanguage: 'en',
  targetLanguage: 'vi',
  timing: { totalMs: 1 },
}
beforeEach(() => localStorage.clear())

describe('shared translation preferences', () => {
  it('leaves a first run pending across launches until a preference is saved', () => {
    localStorage.setItem('unrelated', '1')
    expect(storage.isNewProfile()).toBe(true)
    expect(storage.normalizeExistingSettings()).toBe(true)
    expect(storage.isNewProfile()).toBe(true)
    expect(storage.saveSettings(storage.settings())).toBe(true)
    expect(storage.isNewProfile()).toBe(false)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    expect(storage.normalizeExistingSettings()).toBe(true)
    expect(writes).not.toHaveBeenCalled()
  })

  it.each(['qt.settings', 'qt.history', 'qt.styles', 'qt.glossary'])(
    'treats an existing %s as an upgrade and preserves unreadable records on launch',
    (key) => {
      localStorage.setItem(key, 'broken')
      expect(storage.isNewProfile()).toBe(false)
      expect(storage.normalizeExistingSettings()).toBe(true)
      expect(localStorage.getItem(key)).toBe('broken')
    },
  )

  it('can start locally if the browser denies storage access', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Denied')
    })
    expect(storage.isNewProfile()).toBe(true)
    expect(storage.normalizeExistingSettings()).toBe(true)
    expect(storage.settings().historyEnabled).toBe(false)
  })

  it('only persists supported settings and enforces the history policy on read and write', () => {
    const raw = {
      ...storage.settings(),
      theme: 'dark' as const,
      privateMode: true,
      providerMode: 'byok' as const,
      historyEnabled: true,
      apiKey: 'test sentinel',
      clientToken: 'local',
      sourceContent: 'draft',
    }
    localStorage.setItem('qt.settings', JSON.stringify(raw))
    const restored = storage.settings()
    expect(restored).toMatchObject({
      theme: 'dark',
      privateMode: true,
      providerMode: 'byok',
      historyEnabled: false,
    })
    for (const key of ['apiKey', 'clientToken', 'sourceContent'])
      expect(restored).not.toHaveProperty(key)
    expect(storage.saveSettings(raw)).toBe(true)
    expect(JSON.parse(localStorage.getItem('qt.settings')!)).toEqual({
      ...restored,
      screenVersion: 1,
      connectionVersion: 1,
      activeProfileId: 'builtin.google',
    })
  })

  it.each(['', 'Ctrl+Shift+T'])(
    'migrates the old shortcut %j and preserves a later opt-out',
    (key) => {
      localStorage.setItem(
        'qt.settings',
        JSON.stringify({ globalShortcut: key, quickPopupEnabled: false }),
      )
      expect(storage.settings()).toMatchObject({
        globalShortcut: 'Ctrl+Shift+Q',
        quickPopupEnabled: true,
      })
      expect(storage.normalizeExistingSettings()).toBe(true)
      expect(
        storage.saveSettings({
          ...storage.settings(),
          globalShortcut: '',
          quickPopupEnabled: false,
        }),
      ).toBe(true)
      expect(storage.normalizeExistingSettings()).toBe(true)
      expect(storage.settings()).toMatchObject({ globalShortcut: '', quickPopupEnabled: false })
      expect(storage.settings()).not.toHaveProperty('screenVersion')
    },
  )

  it('ignores unrelated storage, supports external preference changes and unsubscribes', () => {
    const listener = vi.fn()
    const stop = storage.observePreferences(listener)
    const notify = (key: string | null, storageArea: Storage = localStorage) =>
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea }))
    notify('qt.settings', sessionStorage)
    notify('something.else')
    notify('qt.settings')
    notify('qt.styles')
    notify('qt.glossary')
    notify(null)
    stop()
    notify('qt.settings')
    expect(listener.mock.calls).toEqual([['settings'], ['styles'], ['glossary'], ['all']])
  })
})

describe('0.1.0 legacy archive', () => {
  it('keeps default and persisted history disabled without mutating old rows', () => {
    expect(storage.settings().historyEnabled).toBe(false)
    const raw = JSON.stringify([first], null, 2)
    localStorage.setItem('qt.history', raw)
    localStorage.setItem(
      'qt.settings',
      JSON.stringify({
        historyEnabled: true,
        privateMode: true,
        theme: 'dark',
        providerMode: 'byok',
      }),
    )
    const upgraded = storage.settings()
    expect(upgraded).toMatchObject({
      historyEnabled: false,
      privateMode: true,
      theme: 'dark',
      providerMode: 'byok',
    })
    expect(storage.saveSettings({ ...upgraded, historyEnabled: true })).toBe(true)
    expect(JSON.parse(localStorage.getItem('qt.settings')!)).toMatchObject({
      historyEnabled: false,
    })
    expect(storage.history()).toEqual([first])
    expect(localStorage.getItem('qt.history')).toBe(raw)
    expect(storage).not.toHaveProperty('saveHistory')
  })
  it('deletes only the chosen row from the latest archive, including when some older records cannot be displayed', () => {
    const another = { ...first, id: 'b' }
    const unknown = { unknown: true }
    localStorage.setItem('qt.history', JSON.stringify([first, unknown]))
    expect(storage.history()).toEqual([first])
    localStorage.setItem('qt.history', JSON.stringify([first, unknown, another]))
    expect(storage.deleteHistory('a')).toEqual([another])
    expect(JSON.parse(localStorage.getItem('qt.history')!)).toEqual([unknown, another])
    storage.clearHistory()
    expect(localStorage.getItem('qt.history')).toBeNull()
  })
  it('retains unreadable data when loading or when deleting a missing row', () => {
    localStorage.setItem('qt.history', 'broken json')
    expect(storage.history()).toEqual([])
    expect(() => storage.deleteHistory('a')).toThrow()
    expect(localStorage.getItem('qt.history')).toBe('broken json')
  })
  it('does not report deletion if storage rejected it', () => {
    localStorage.setItem('qt.history', JSON.stringify([first]))
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('Storage unavailable')
    })
    expect(() => storage.deleteHistory(first.id)).toThrow()
    expect(storage.history()).toEqual([first])
  })
})

it.each([
  ['byok', 'builtin.google'],
  ['mock', 'builtin.mock'],
  ['managed-proxy', 'builtin.proxy'],
])(
  'migrates %s exactly once without changing models or introducing secrets',
  (providerMode, id) => {
    const modelRaw = JSON.stringify(storage.models())
    localStorage.setItem('qt.geminiModels.v2', modelRaw)
    localStorage.setItem(
      'qt.settings',
      JSON.stringify({ providerMode, theme: 'dark', targetLanguage: 'ko', key: 'sentinel' }),
    )
    expect(storage.normalizeExistingSettings()).toBe(true)
    const saved = localStorage.getItem('qt.settings')!
    expect(JSON.parse(saved)).toMatchObject({
      connectionVersion: 1,
      activeProfileId: id,
      providerMode,
      theme: 'dark',
      targetLanguage: 'ko',
    })
    expect(saved).not.toContain('sentinel')
    expect(storage.settings().providerMode).toBe(providerMode)
    const writes = vi.spyOn(Storage.prototype, 'setItem')
    expect(storage.normalizeExistingSettings()).toBe(true)
    expect(writes).not.toHaveBeenCalled()
    expect(localStorage.getItem('qt.geminiModels.v2')).toBe(modelRaw)
  },
)
it('keeps the old provider on a failed migration and recovers on the next launch', () => {
  const raw = JSON.stringify({ providerMode: 'managed-proxy' })
  localStorage.setItem('qt.settings', raw)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw Error('full')
  })
  expect(storage.normalizeExistingSettings()).toBe(false)
  expect(localStorage.getItem('qt.settings')).toBe(raw)
  expect(storage.normalizeExistingSettings()).toBe(true)
  expect(storage.settings().providerMode).toBe('managed-proxy')
})
