import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Each test file gets its own modules, so its own empty database, data folder and rate-limit counters.
    setupFiles: ['test/setup.ts'],
    isolate: true,
  },
})
