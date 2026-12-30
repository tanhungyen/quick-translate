import { clearChat, decodeChat, latestChat } from './chatDiagnostics'
const id = 'a'.repeat(32)
it('isolates revisions, strips payloads and only reports meaningful retry times', () => {
  const raw = { ms: 70, status: 429, retryAfter: 17, attempted: true, failure: 'chatRate' }
  expect(() => decodeChat(raw, 'first', id, 'translate')).toThrow(
    expect.objectContaining({
      code: 'chatRate',
      retryAt: expect.any(Number),
    }),
  )
  expect(latestChat('first')).toEqual({
    ms: 70,
    status: 429,
    retryAfter: 17,
    retryAt: expect.any(Number),
    attempted: true,
    error: 'chatRate',
    action: 'translate',
    id,
  })
  decodeChat({ ms: 9, status: 200, value: 'sample body', retryAfter: 5 }, 'second', id, 'sample')
  expect(latestChat('second')?.retryAfter).toBeNull()
  expect(latestChat('second')?.retryAt).toBeUndefined()
  expect(JSON.stringify(latestChat('second'))).not.toContain('sample body')
  clearChat('first')
  expect(latestChat('first')).toBeUndefined()
  expect(latestChat('second')?.status).toBe(200)
  clearChat('second')
})
it.each([
  { status: 700 },
  { retryAfter: 86401 },
  { ms: -3 },
  { body: 'private' },
  { failure: 'private' },
  { status: 401 },
])('rejects malformed or inconsistent receipts %j', (extra) => {
  expect(() => decodeChat({ value: 'ok', ms: 1, ...extra }, 'third', id, 'sample')).toThrow()
  expect(JSON.stringify(latestChat('third') ?? {})).not.toContain('private')
})
