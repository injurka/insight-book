import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))

/**
 * Изоляция данных: на каждый прогон создаётся свежая временная директория
 * с чистой SQLite БД, каталогом и загрузками.
 * Сервер сам применяет миграции и сидит admin/admin (AUTH_MODE=multi).
 */
const E2E_TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'insight-book-e2e-'))

// Порты отличаются от dev-дефолтов (4445/5173), чтобы не конфликтовать
// с локально запущенным dev-окружением.
const SERVER_PORT = Number(process.env.E2E_SERVER_PORT || 4455)
const CLIENT_PORT = Number(process.env.E2E_CLIENT_PORT || 5273)

const providerPort = process.env.E2E_PROVIDER_PORT || '4456'
const providerUrl = `http://127.0.0.1:${providerPort}`
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`
// vite dev слушает только localhost (::1), поэтому не 127.0.0.1
const CLIENT_URL = `http://localhost:${CLIENT_PORT}`

export default defineConfig({
  globalSetup: './global-setup.ts',
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1, // общий сервер + rate-limit на /api/auth/login (5 req/min)
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: CLIENT_URL,
    locale: 'ru-RU',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.E2E_CHROME_PATH },
    video: process.env.E2E_CHROME_PATH ? 'off' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'bun --no-env-file e2e/manga-provider.ts',
      cwd: path.resolve(E2E_DIR, '../apps/server'),
      url: providerUrl,
      env: { PORT: providerPort },
    },
    {
      // API-сервер: Bun + Elysia + SQLite, чистая БД на каждый прогон
      command: 'bun --no-env-file src/index.ts',
      cwd: path.resolve(E2E_DIR, '../apps/server'),
      url: `${SERVER_URL}/health/ready`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: String(SERVER_PORT),
        NODE_ENV: 'development',
        AUTH_MODE: 'multi',
        WORKER_COUNT: '2',
        UPLOAD_STORAGE: 'local',
        AI_CONFIG_PATH: path.join(E2E_TMP_DIR, 'ai-config.json'),
        OCR_API_URL: providerUrl,
        LLM_API_URL: providerUrl,
        OCR_API_KEY: 'test',
        LLM_API_KEY: 'test',
        ADMIN_USERNAME: 'admin',
        ADMIN_PASSWORD: 'admin',
        JWT_SECRET: 'e2e-test-jwt-secret-key-for-playwright-min-32-chars',
        DB_PATH: path.join(E2E_TMP_DIR, 'insight-book.sqlite'),
        CATALOG_DB_PATH: path.join(E2E_TMP_DIR, 'catalog.sqlite'),
        UPLOADS_PATH: path.join(E2E_TMP_DIR, 'uploads'),
        DUMPS_PATH: path.join(E2E_TMP_DIR, 'dumps'),
        ENABLE_AUTO_DUMP: 'false',
        FRONTEND_URL: CLIENT_URL,
      },
    },
    {
      // Клиент: vite dev (быстрый старт без полной сборки с module federation + PWA).
      // VITE_API_URL='/' заставляет клиента ходить на /api того же origin,
      // запросы уходят через vite proxy на e2e-сервер (без CORS).
      command: process.env.E2E_PREVIEW === '1'
        ? `bunx vite preview --config build/vite.config.web.ts --port ${CLIENT_PORT} --strictPort`
        : `bunx vite --config build/vite.config.web.ts --port ${CLIENT_PORT} --strictPort`,
      cwd: path.resolve(E2E_DIR, '../apps/client'),
      url: CLIENT_URL,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        VITE_API_URL: '/',
        API_PROXY_TARGET: SERVER_URL,
      },
    },
  ],
})
