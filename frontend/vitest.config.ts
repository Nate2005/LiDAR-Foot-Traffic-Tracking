import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      exclude: [...configDefaults.exclude, 'e2e/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      coverage: {
        provider: 'v8',
        // Application code that has tests. Map rendering needs WebGL and is
        // covered by manual testing, so services/ and styles/ are left out.
        include: [
          'src/components/**',
          'src/composables/**',
          'src/data/**',
          'src/views/**',
        ],
        reporter: ['text', 'lcov'],
        thresholds: { lines: 75, statements: 75, functions: 75, branches: 75 },
      },
    },
  }),
)
