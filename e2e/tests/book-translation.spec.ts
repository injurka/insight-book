import { expect, openAsAdmin, test } from '../fixtures'
import { E2E_SERVER_URL, uploadBookViaApi } from './reader-ai.helpers'

test('translation stats count processed pages and open in a mobile drawer', async ({ page, request }) => {
  const { book, token } = await uploadBookViaApi(request, 'Translation Stats')
  const bookUrl = `${E2E_SERVER_URL}/api/books/${book.id}`
  const headers = { Authorization: `Bearer ${token}` }
  const before = await request.get(`${bookUrl}/info`, { headers })
  expect(before.ok()).toBe(true)
  expect(await before.json()).toMatchObject({ analyzedPages: 0 })

  for (let read = 0; read < 2; read++) {
    const result = await request.get(`${bookUrl}/page/1?sync=true`, { headers })
    expect(result.ok()).toBe(true)
  }

  const after = await request.get(`${bookUrl}/info`, { headers })
  expect(after.ok()).toBe(true)
  expect(await after.json()).toMatchObject({ analyzedPages: 1 })

  await page.route(url => url.pathname === `/api/books/${book.id}/info`, async (route) => {
    const response = await route.fetch()
    const info = await response.json()
    await route.fulfill({ response, json: { ...info, analysesCount: 9293, cachedSentences: 9293, cachedWords: 0 } })
  })
  let coverageRequests = 0
  await page.route(url => url.pathname === `/api/books/${book.id}/sentence-coverage`, async (route) => {
    coverageRequests++
    await route.continue()
  })
  await openAsAdmin(page)
  await page.goto(`/book/${book.id}`)

  const title = 'Доступность перевода'
  const trigger = page.getByRole('button', { name: title })
  await trigger.click()
  const popover = page.getByRole('region', { name: title })
  await expect(popover.locator('.cs-card--pages b')).toHaveText('1')
  const sentences = popover.locator('.cs-card--sentences')
  await expect(sentences.getByText('Переведено предложений')).toBeVisible()
  await expect(sentences.locator('b')).toHaveText('0')
  await expect(sentences.locator('.cs-total')).toHaveText(/\/ [1-9]/)

  await page.setViewportSize({ width: 390, height: 600 })
  await expect(popover).toBeHidden()
  await trigger.click()

  const drawer = page.getByRole('dialog', { name: title })
  await expect(drawer).toHaveCSS('bottom', '0px')
  await expect(drawer.locator('.cs-card--pages b')).toHaveText('1')
  await expect(drawer.getByText('Переведено предложений')).toBeVisible()
  await drawer.getByRole('button', { name: 'Закрыть' }).click()
  await expect(drawer).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(coverageRequests).toBe(1)
})
