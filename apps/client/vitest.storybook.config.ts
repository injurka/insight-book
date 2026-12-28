import path from 'node:path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './build/vite.config.web.ts'

export default mergeConfig(viteConfig, defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    projects: [{
      extends: true,
      optimizeDeps: {
        include: ['aria-query'],
      },
      plugins: [
        storybookTest({
          configDir: path.join(import.meta.dirname, '.storybook'),
        }),
      ],
      test: {
        name: 'storybook',
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({
            launchOptions: { executablePath: process.env.E2E_CHROME_PATH || undefined },
          }),
          instances: [{
            browser: 'chromium',
          }],
        },
      },
    }],
  },
}))
