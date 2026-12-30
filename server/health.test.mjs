import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const { AbortSignal, fetch } = globalThis

// Startup includes a cold SDK import. Time that separately from the actual loopback health request.
const synthetic = 'z'.repeat(25)
for (const [scenario, key, overrides, configured] of [
  ['missing key', '', { RATE_LIMIT_MAX: '1' }, false],
  ['0.1.0 placeholder key', 'replace_with_server_side_secret', {}, false],
  ['unavailable Fast model', synthetic, { GEMINI_FAST_MODEL: 'unknown' }, false],
  ['unavailable Quality model', synthetic, { GEMINI_QUALITY_MODEL: 'retired' }, false],
  ['valid text configuration', synthetic, { GEMINI_IMAGE_MODEL: 'unavailable' }, true],
]) {
  test('proxy readiness with ' + scenario, { timeout: 35000 }, async (t) => {
    const child = spawn(process.execPath, ['server/dist/index.js'], {
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GEMINI_API_KEY: key,
        ...overrides,
        CLIENT_TOKEN_HASHES: '',
        HOST: '127.0.0.1',
        PORT: '0',
        LOG_LEVEL: 'info',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const closed = once(child, 'exit')
        child.kill()
        await closed
      }
    })
    const lines = createInterface({ input: child.stdout })
    const signal = AbortSignal.timeout(30000)
    const started = await Promise.race([
      once(lines, 'line', { signal }),
      once(child, 'exit', { signal }).then(() => {
        throw new Error('Proxy exited before listening')
      }),
    ])
    const origin = started[0].match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(origin, 'Expected a local server port')
    const health = await fetch(origin + '/health', { signal: AbortSignal.timeout(3000) })
    assert.equal(health.status, 200)
    const status = await health.json()
    assert.equal(status.ok, true)
    assert.equal(status.service, 'quick-translate-proxy')
    assert.equal(status.configured, configured)
    assert.equal(status.requiresAuth, false)
    assert.ok(!JSON.stringify(status).includes(synthetic))
    if (overrides.RATE_LIMIT_MAX) {
      const limited = await fetch(origin + '/health', {
        headers: { Origin: 'http://tauri.localhost' },
        signal: AbortSignal.timeout(3000),
      })
      assert.equal(limited.status, 429)
      const { error } = await limited.json()
      assert.equal(error.code, 'RATE_LIMITED')
      assert.equal(error.retryable, true)
      assert.match(limited.headers.get('retry-after') ?? '', /^[1-9]\d*$/)
      assert.match(limited.headers.get('access-control-expose-headers') ?? '', /retry-after/i)
    }
  })
}
