import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Let jsdom own storage. Node 26 exposes its own file-backed global by default.
    pool: 'threads',
    maxWorkers: 4,
    execArgv: ['--no-experimental-webstorage'],
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    restoreMocks: true,
    unstubGlobals: true,
    setupFiles: './src/setupTests.ts',
    globals: true,
  },
})
