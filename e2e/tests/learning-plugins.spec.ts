import type { Page } from '@playwright/test'
import { expect, openAsAdmin, test } from '../fixtures'
import { OMEGA_BOOK, uploadEpubViaApi } from '../offline.helpers'
import { seedDictionaryWords } from './srs.helpers'

async function settings(page: Page) {
  await page.goto('/settings')
  await page.getByText('Плагины', { exact: true }).first().click()
  const builtIns = page.locator('.section-group').filter({ has: page.getByRole('heading', { name: 'Встроенные модули', exact: true }) })
  const toggle = (name: string) => builtIns.locator('.plugin-card').filter({ has: page.getByRole('heading', { name, exact: true }) }).getByRole('checkbox')

  return { builtIns, today: toggle('Сегодня'), insights: toggle('Сложность глав') }
}

test('built-in learning plugins are opt-in and work independently and together', async ({ page, request }, testInfo) => {
  const calls: string[] = []
  const remoteManifests: string[] = []
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    if (new URL(req.url()).pathname.endsWith('/manifest.json'))
      remoteManifests.push(req.url())
    if (req.url().includes('/api/learning/'))
      calls.push(new URL(req.url()).pathname)
  })
  await openAsAdmin(page)
  await expect(page.locator('.library-view')).toBeVisible()
  const book = await uploadEpubViaApi(page, OMEGA_BOOK)
  const response = await page.request.post('/api/auth/session/refresh', { data: {} })
  const { accessToken } = await response.json() as { accessToken: string }
  const headers = { Authorization: `Bearer ${accessToken}` }
  await expect(await page.request.post('/api/highlights', {
    headers, data: { bookId: book.id, pageNum: 1, text: 'Omega offline marker alpha', translation: 'Метка', color: '#fde047' },
  })).toBeOK()
  await seedDictionaryWords(request, [{ word: 'marker', translation: 'маркер' }])
  await page.goto('/book/' + book.id)
  await expect(page.getByRole('heading', { name: book.title })).toBeVisible()
  const profile = page.getByTestId('reading-profile')
  await expect(profile).toHaveCount(0)
  const { today, insights, builtIns } = await settings(page)
  await expect(today).not.toBeChecked()
  await expect(insights).not.toBeChecked()
  expect(calls).toEqual([])

  await builtIns.screenshot({ path: testInfo.outputPath('built-ins.png'), animations: 'disabled' })
  await today.click()
  await expect(today).toBeChecked()
  await page.goto('/')
  await page.getByRole('button', { name: /Сегодня.*мин/ }).click()
  const main = page.locator('.today')
  const newWords = main.locator('[data-task="core:new"]')
  const read = main.locator('[data-task^="core:read-"]')
  await expect(newWords).toBeVisible()
  await expect(read).toContainText(book.title)
  expect(calls.every(path => !path.includes('reading-insights') && !path.includes('/books/'))).toBe(true)
  await main.getByRole('button', { name: '30 мин', exact: true }).click()
  const quote = main.locator('[data-task="core:quote"]')
  await quote.getByText(/Начать/).click()
  for (const word of ['Omega', 'offline', 'marker', 'alpha'])
    await page.locator('.pool-area').getByText(word, { exact: true }).click()
  await page.getByRole('button', { name: 'Проверить', exact: true }).click()
  await expect(quote).toContainText('1/1')
  await page.locator('.dialog-actions').getByRole('button', { name: 'Закрыть', exact: true }).click()
  await read.getByText('Пропустить').click()
  await read.getByText('Вернуть').click()
  await newWords.getByText(/Начать/).click()
  const dialog = page.locator('.srs-dialog')
  await dialog.getByRole('button', { name: 'Показать ответ' }).click()
  await dialog.locator('button.grade-btn.primary', { hasText: 'Хорошо' }).click()
  await expect(newWords).toContainText('1/1')
  await page.reload()
  await expect(newWords).toContainText('1/1')
  await expect(main.getByRole('button', { name: '30 мин' })).toHaveAttribute('aria-pressed', 'true')
  await read.getByText(/Начать/).click()
  await expect(page.locator('.reader-content').first()).toContainText(OMEGA_BOOK.marker)
  await page.getByText('Страница прочитана', { exact: false }).click()
  await page.locator('.reading-task').getByText(/Сегодня/).click()
  await expect(read).toContainText('1/')
  await main.getByText('На сегодня хватит').click()
  await expect(main).toContainText('На сегодня всё')
  await main.getByText('Продолжить занятия').click()
  await main.getByText('История', { exact: true }).click()
  await expect(main.locator('.calendar button')).toHaveCount(28)

  await settings(page)
  await today.click()
  await expect(today).not.toBeChecked()
  await insights.click()
  await expect(insights).toBeChecked()
  calls.length = 0
  await page.goto('/book/' + book.id)
  await expect(profile).toContainText('Обработано страниц')
  await expect(profile).toContainText('Мало данных')
  await profile.getByRole('button', { name: /Подготовиться/ }).click()
  const firstWord = await profile.locator('.practice h2').innerText()
  await profile.getByText('Знаю', { exact: true }).first().click()
  await page.reload()
  await profile.locator('summary').click()
  await expect(profile.locator('.word-row').filter({ has: page.getByText(firstWord, { exact: false }) }).first()).toContainText('Знакомы')
  expect(calls.some(path => path.includes('today') || path.includes('feed'))).toBe(false)

  await settings(page)
  await today.click()
  await expect(today).toBeChecked()
  await page.goto('/plugin/today')
  const prepare = main.locator('[data-task^="reading-insights:"]')
  await expect(prepare).toContainText('Подготовиться к главе')
  await page.setViewportSize({ width: 360, height: 760 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await page.screenshot({ path: testInfo.outputPath('today.png'), animations: 'disabled' })
  await prepare.getByText(/Начать/).click()
  await expect(profile.locator('.practice')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('insights.png'), animations: 'disabled' })
  const preparedWord = await profile.locator('.practice h2').innerText()
  await profile.getByText('Нужно повторить', { exact: true }).first().click()
  await page.goto('/plugin/today')
  await expect(prepare).toContainText('1/')
  await prepare.getByText(/Продолжить/).click()
  await expect(profile.locator('.practice h2')).toBeVisible()
  await expect(profile.locator('.practice h2')).not.toHaveText(preparedWord)
  await page.goto('/plugin/reading-insights')
  const syncSettings = page.waitForResponse(response => response.url().includes('/api/learning/state/reading-insights') && response.request().method() === 'PUT' && response.ok())
  await page.getByLabel('Предлагать задания в «Сегодня»').uncheck()
  await syncSettings
  await page.goto('/plugin/today')
  await expect(read).toBeVisible()
  await expect(main.locator('[data-task="grammar-rules:rules"]')).toBeVisible()
  await expect(prepare).toHaveCount(0)
  expect(remoteManifests).toEqual([])
  expect(errors).toEqual([])
})


test('Today starts only by choice and syncs changes made offline to another device', async ({ context, page, browser }) => {
  test.skip(process.env.E2E_PREVIEW !== '1', 'Needs the offline production service worker.')
  await openAsAdmin(page)
  const { today } = await settings(page)
  await today.click()
  await expect(today).toBeChecked()
  await page.goto('/plugin/today')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  const main = page.locator('.today')
  await main.getByText('Мой план', { exact: true }).click()
  await main.getByLabel('При запуске приложения').selectOption('today')
  const saved = page.waitForResponse(response => response.url().includes('/api/learning/state/today') && response.request().method() === 'PUT' && response.ok())
  await main.getByText('Сохранить', { exact: true }).click()
  await saved
  await page.goto('/')
  await expect(page).toHaveURL(/\/plugin\/today$/)
  await expect(main.locator('article').first()).toBeVisible()
  await context.setOffline(true)
  await expect(main.getByText(/Без сети доступны/)).toBeVisible()
  await main.getByText('60 мин', { exact: true }).click()
  await page.reload()
  await expect(main.getByText('60 мин', { exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(main.locator('[data-task="dialogue-trainer:dialogue"]')).toHaveCount(0)
  const synced = page.waitForResponse(response => response.url().includes('/api/learning/state/today') && response.request().method() === 'PUT' && response.ok(), { timeout: 10000 })
  await context.setOffline(false)
  await synced
  const another = await browser.newPage()
  try {
    await another.addInitScript(() => {
      localStorage.setItem('insight_onboarding_completed', 'true')
      localStorage.setItem('global-built-in-plugin-overrides', '{"today":true}')
    })
    await openAsAdmin(another)
    await another.goto('/plugin/today')
    await expect(another.locator('.today').getByText('60 мин', { exact: true })).toHaveAttribute('aria-pressed', 'true')
  }
  finally {
    await another.close()
  }
  await settings(page)
  await today.click()
  await expect(today).not.toBeChecked()
  await page.goto('/')
  await expect(page.locator('.library-view')).toBeVisible()
  await expect(page.getByRole('button', { name: /Сегодня.*мин/ })).toHaveCount(0)
})

test('learning journals reject stale updates and isolate the two plugins and target languages', async ({ page }) => {
  await openAsAdmin(page)
  const response = await page.request.post('/api/auth/session/refresh', { data: {} })
  const { accessToken } = await response.json() as { accessToken: string }
  const headers = { Authorization: `Bearer ${accessToken}` }
  const path = '/api/learning/state/today?targetLang=zh'
  const first = { data: JSON.stringify({ changed: 1 }), revision: 0 }
  const second = { data: JSON.stringify({ changed: 2 }), revision: 0 }
  const write = (data: typeof first) => page.request.put(path, { headers, data }).then(response => response.json())
  expect((await page.request.get(path)).status()).toBe(401)
  expect(await write(first)).toEqual({ saved: true, data: first.data, revision: 1 })
  expect(await write(second)).toEqual({ saved: false, data: first.data, revision: 1 })
  expect(await write({ ...second, revision: 1 })).toEqual({ saved: true, data: second.data, revision: 2 })
  for (const url of [path.replace('today', 'reading-insights'), path.replace('zh', 'en')]) {
    const other = await page.request.get(url, { headers })
    expect(await other.json()).toEqual({ data: '', revision: 0 })
  }
})
