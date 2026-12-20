import { expect, loginAsAdmin, openAsAdmin, test } from '../fixtures'
import { OMEGA_BOOK, uploadEpubViaApi, ZETA_BOOK } from '../offline.helpers'

test('onboarding fits short screens and advances one step per click', async ({ page }) => {
  await page.goto('/onboarding')

  for (const [width, height] of [[320, 568], [360, 640], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('button', { name: 'Следующий шаг' })).toBeInViewport({ ratio: 1 })
  }

  await page.getByRole('button', { name: /смахни пыль с книги/i }).click()
  await expect(page.getByRole('heading', { name: 'Магия касания' })).toBeVisible()
})

test('login, open a book from the shelf, return and delete it', async ({ page }) => {
  await loginAsAdmin(page)
  await expect(page.locator('.library-view')).toBeVisible()
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  await page.reload()
  const card = page.locator('.book-card').filter({ hasText: book.title })
  await card.locator('.open-book').click()
  await expect(page.getByRole('heading', { name: book.title })).toBeVisible()
  await page.locator('.page-header button').first().click()
  await card.hover()
  await card.locator('.edit-btn').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click()
  const confirm = page.getByRole('dialog').filter({ hasText: 'Вы уверены, что хотите удалить эту книгу?' })
  await confirm.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(card).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.library-view')).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('a saved book can be reopened in a new offline tab', async ({ context, page }) => {
  test.skip(process.env.E2E_PREVIEW !== '1', 'Requires a production build with an active service worker.')
  await openAsAdmin(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  const book = await uploadEpubViaApi(page, OMEGA_BOOK, true)
  await page.goto(`/book/${book.id}`)
  await page.getByRole('button', { name: 'Кэшировать', exact: true }).click()
  await page.getByRole('button', { name: 'Начать', exact: true }).click()
  await expect(page.getByText('Успешно завершено!')).toBeVisible()
  await page.locator('.dialog-footer').getByRole('button', { name: 'Закрыть' }).click()
  await page.getByRole('button', { name: /Начать чтение|Продолжить чтение/ }).click()
  await expect(page.locator('.reader-content').first()).toContainText(OMEGA_BOOK.marker)
  const reader = page.url()
  await page.close()
  await context.setOffline(true)
  const next = await context.newPage()
  await next.goto('/')
  await expect(next.locator('.book-card').filter({ hasText: book.title })).toBeVisible()
  await next.goto(reader)
  await expect(next.locator('.reader-content').first()).toContainText(OMEGA_BOOK.marker)
})
