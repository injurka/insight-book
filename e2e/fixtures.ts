import type { APIRequestContext, BrowserContext, Page, TestInfo } from '@playwright/test'
import { test as base } from '@playwright/test'

export const ADMIN_CREDENTIALS = { login: 'admin', password: 'admin' }

let adminToken = process.env.INSIGHT_E2E_ADMIN_TOKEN

export async function getAdminToken(request: APIRequestContext) {
  if (!adminToken) {
    const login = await request.post('/api/auth/login', { data: ADMIN_CREDENTIALS })
    if (!login.ok())
      throw new Error(`E2E admin login failed (${login.status()})`)

    const response = await login.json() as { token: string }
    adminToken = response.token
  }

  return adminToken
}

const testData = new WeakMap<TestInfo, Set<string>>()

export function trackUploadedBook(id: number) {
  testData.get(test.info())!.add(`/api/books/${id}`)
}

export function trackDictionaryDeck(id: number) {
  testData.get(test.info())!.add(`/api/dictionary/decks/${id}?mode=keep`)
}

export function trackDictionaryWord(word: string, language = 'en') {
  testData.get(test.info())!.add(`/api/dictionary/${encodeURIComponent(word)}?language=${language}&targetLang=ru`)
}

export function cleanupEnglishWords(...words: string[]) {
  test.beforeEach(() => {
    for (const word of words)
      trackDictionaryWord(word)
  })
}

// A full run shares the API's 60 requests/minute session budget. Reserve room
// for reloads within the next test, including the longer plugin scenarios.
const sessionRequests: number[] = []

const observed = new WeakSet<BrowserContext>()

async function prepareSession(context: BrowserContext) {
  if (observed.has(context))
    return
  observed.add(context)

  const cutoff = Date.now() - 60_000
  while (sessionRequests.length && sessionRequests[0] <= cutoff)
    sessionRequests.shift()

  if (sessionRequests.length >= 40) {
    const delay = sessionRequests[sessionRequests.length - 40] - cutoff + 250
    test.setTimeout(test.info().timeout + delay)
    await new Promise(resolve => setTimeout(resolve, delay))
  }

  // Reserve one APIRequestContext upgrade, including manual manga/reader setup.
  sessionRequests.push(Date.now())
  context.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/auth/session/refresh')
      sessionRequests.push(Date.now())
  })
}

export async function openAsAdmin(page: Page) {
  await prepareSession(page.context())
  const adminToken = await getAdminToken(page.request)
  const session = await page.request.post('/api/auth/session/upgrade', {
    headers: { Authorization: `Bearer ${adminToken}` },
  })
  if (!session.ok())
    throw new Error(`E2E admin session setup failed (${session.status()})`)

  await page.addInitScript(() => {
    if (!sessionStorage.getItem('insight_e2e_session_initialized')) {
      localStorage.setItem('insight_auth_active', '1')
      sessionStorage.setItem('insight_e2e_session_initialized', '1')
    }
  })
  const ready = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/me' && response.ok())
  await page.goto('/')
  await ready
}

/**
 * Базовый test с подготовленным контекстом:
 * - пропускает онбординг (router guard редиректит на /onboarding без этого флага).
 */
export const test = base.extend<{ cleanupData: void }>({
  cleanupData: [async ({ request }, use, info) => {
    const paths = new Set<string>()
    testData.set(info, paths)
    await use()
    testData.delete(info)

    if (!paths.size)
      return

    // The test may have closed its pages, gone offline or already deleted the book.
    const headers = { Authorization: `Bearer ${await getAdminToken(request)}` }
    const failed: string[] = []
    for (const path of paths) {
      const response = await request.delete(path, { headers })
      if (!response.ok() && response.status() !== 404)
        failed.push(`${path} (${response.status()})`)
    }
    if (failed.length)
      throw new Error(`Failed to clean up test data: ${failed.join(', ')}`)
  }, { auto: true }],
  context: async ({ context }, use) => {
    await prepareSession(context)
    await context.addInitScript(() => {
      localStorage.setItem('insight_onboarding_completed', 'true')
    })
    await use(context)
  },
})

export { expect } from '@playwright/test'

/**
 * Логин через UI формой «Логин или email / Пароль».
 * Форма скрыта: показывается по long-press (1s) или тройному клику на бейдже.
 */
export async function loginAsAdmin(page: Page) {
  await page.goto('/sign-in')

  const badge = page.locator('.auth-badge')
  const box = await badge.boundingBox()
  if (!box)
    throw new Error('Auth badge not found on /sign-in')

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(1100)
  await page.mouse.up()

  await page.getByPlaceholder('Логин или email').fill(ADMIN_CREDENTIALS.login)
  await page.getByPlaceholder('Пароль').fill(ADMIN_CREDENTIALS.password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
}
