import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startOcrEngine } from '../infrastructure/ocrEngine'
import { createOcrSession, useOcrSession } from './ocrSession'

vi.mock('../infrastructure/ocrEngine', () => ({ startOcrEngine: vi.fn(), ocrParameters: {} }))

const image = new Blob(['sample'])
const signal = new AbortController().signal
function worker() {
  const instance = {
    recognize: vi.fn().mockResolvedValue({ data: { text: ' sample ' } }),
    setParameters: vi.fn().mockResolvedValue({}),
    terminate: vi.fn().mockResolvedValue(undefined),
  }
  vi.mocked(startOcrEngine).mockResolvedValueOnce(
    instance as unknown as Awaited<ReturnType<typeof startOcrEngine>>,
  )
  return instance
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
})
afterEach(() => vi.useRealTimers())

it('reuses one reader and actually recognizes each new image, then releases it after idle', async () => {
  const session = createOcrSession(false)
  const first = worker()
  await expect(session.read(image, 'auto', signal)).resolves.toBe('sample')
  await vi.advanceTimersByTimeAsync(59_999)
  const next = new Blob(['other'])
  first.recognize.mockResolvedValueOnce({ data: { text: ' second ' } })
  await expect(session.read(next, 'auto', signal)).resolves.toBe('second')
  expect(first.recognize).toHaveBeenLastCalledWith(next)
  expect(startOcrEngine).toHaveBeenCalledOnce()
  expect(first.setParameters).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(59_999)
  expect(first.terminate).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(first.terminate).toHaveBeenCalledOnce()
  const fresh = worker()
  await session.read(image, 'auto', signal)
  session.close()
  expect(fresh.terminate).toHaveBeenCalledOnce()
})

it('expires on the next read even if Windows suspended idle timers', async () => {
  const session = createOcrSession(false)
  const old = worker()
  await session.read(image, 'ko', signal)
  vi.setSystemTime(Date.now() + 61_000)
  worker()
  await session.read(image, 'ko', signal)
  expect(old.terminate).toHaveBeenCalledOnce()
  expect(startOcrEngine).toHaveBeenCalledTimes(2)
  session.close()
})

it('discards the worker after a decoding failure or language switch', async () => {
  const session = createOcrSession(false)
  const one = worker(),
    two = worker(),
    three = worker()
  await session.read(image, 'en', signal)
  two.recognize.mockRejectedValueOnce(new Error('failed'))
  await expect(session.read(image, 'ko', signal)).rejects.toThrow('failed')
  expect(one.terminate).toHaveBeenCalledOnce()
  expect(two.terminate).toHaveBeenCalledOnce()
  await session.read(image, 'ko', signal)
  expect(three.recognize).toHaveBeenCalledOnce()
  session.close()
})

it('does not let cancelled work or stale completion replace the next reader', async () => {
  const session = createOcrSession(false)
  const old = worker(),
    next = worker()
  const cancel = new AbortController()
  let resolve!: () => void
  old.recognize.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = () => r({ data: { text: 'old' } })
      }),
  )
  const first = session.read(image, 'en', cancel.signal)
  await vi.waitFor(() => expect(old.recognize).toHaveBeenCalledOnce())
  cancel.abort()
  const current = session.read(image, 'en', signal)
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  await expect(current).resolves.toBe('sample')
  resolve()
  await session.read(image, 'en', signal)
  expect(old.terminate).toHaveBeenCalledOnce()
  expect(next.recognize).toHaveBeenCalledTimes(2)
  session.close()
})

it('disposes a worker that finishes initializing after cancellation without recognizing pixels', async () => {
  const session = createOcrSession(false)
  const pending = { terminate: vi.fn(), recognize: vi.fn() }
  let finish!: () => void
  vi.mocked(startOcrEngine).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(pending as unknown as Awaited<ReturnType<typeof startOcrEngine>>)
      }),
  )
  const read = session.read(image, 'en', signal)
  await vi.waitFor(() => expect(startOcrEngine).toHaveBeenCalledOnce())
  session.close()
  await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  finish()
  await vi.waitFor(() => expect(pending.terminate).toHaveBeenCalledOnce())
  expect(pending.recognize).not.toHaveBeenCalled()
})

it('shares one deadline across auto passes and releases its worker on timeout', async () => {
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  const session = createOcrSession(false)
  const active = worker()
  active.recognize.mockImplementationOnce(async () => {
    deadline.abort(new DOMException('OCR deadline', 'TimeoutError'))
    return { data: { text: '' } }
  })
  try {
    await expect(session.read(image, 'auto', signal)).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000)
    expect(active.recognize).toHaveBeenCalledOnce()
    expect(active.terminate).toHaveBeenCalledOnce()
  } finally {
    timeout.mockRestore()
    session.close()
  }
})

it('separates workspaces and drops the reader on privacy change, every private read and unmount', async () => {
  const first = worker(),
    second = worker(),
    priv1 = worker(),
    priv2 = worker()
  const a = renderHook((privateMode: boolean) => useOcrSession('en', privateMode), {
    initialProps: false,
  })
  const b = renderHook(() => useOcrSession('en', false))
  await act(async () => {
    await a.result.current.read(image, 'en', signal)
    await b.result.current.read(image, 'en', signal)
  })
  a.rerender(true)
  expect(first.terminate).toHaveBeenCalledOnce()
  expect(second.terminate).not.toHaveBeenCalled()
  await a.result.current.read(image, 'en', signal)
  expect(priv1.terminate).toHaveBeenCalledOnce()
  await a.result.current.read(image, 'en', signal)
  expect(priv2.terminate).toHaveBeenCalledOnce()
  a.unmount()
  b.unmount()
  expect(second.terminate).toHaveBeenCalledOnce()
})
