import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // DSH supplies the real atoms at runtime; tests use a double with the same contract (see the file).
      '@deepseek-ai/dsh-client-ui-primitives': fileURLToPath(new URL('./tests/client/support/ui-primitives.tsx', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
