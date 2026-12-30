import { expect, getAdminToken, loginAsAdmin, openAsAdmin, test } from '../fixtures'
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

test('renaming a book preserves a concurrent withdrawal and reading status', async ({ page }) => {
  await openAsAdmin(page)
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  const headers = { Authorization: `Bearer ${await getAdminToken(page.request)}` }
  const path = `/api/books/${book.id}`
  const info = async () => (await page.request.get(`${path}/info`, { headers })).json()
  const patch = async (data: object) => expect(await page.request.patch(path, { headers, data })).toBeOK()
  const original = await info()
  const card = (title: string) => page.locator('.book-card').filter({ hasText: title })
  async function edit(title: string, next: string, withdraw: boolean) {
    await page.goto(withdraw ? '/?view=reading-now' : '/?view=have-read')
    await card(title).hover()
    await card(title).locator('.edit-btn').click()
    await page.locator('#edit-book-title').fill(next)
    if (withdraw) {
      await patch({ publicStatus: 'private' })
      await patch({ status: 'have-read' })
    }
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'PATCH')
    await page.getByRole('dialog').getByRole('button', { name: 'Сохранить', exact: true }).click()
    const response = await saved
    expect(response.request().postDataJSON()).toEqual({ title: next, expected: { title } })
    expect(response.ok()).toBe(true)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.goto('/?view=have-read')
    await expect(card(next)).toBeVisible()
  }
  await patch({ publicStatus: 'pending' })
  const renamed = `Withdrawn ${book.title}`
  await edit(book.title, renamed, true)
  await expect.poll(info).toMatchObject({ title: renamed, publicStatus: 'private', status: 'have-read', createdAt: original.createdAt })
  await patch({ publicStatus: 'pending' })
  const review = await page.request.get(`/api/admin/books/${book.id}/review`, { headers })
  await expect(review).toBeOK()
  const { revision } = await review.json()
  await expect(await page.request.patch(`/api/admin/books/${book.id}/public-status`, { headers, data: { status: 'rejected', revision } })).toBeOK()
  const corrected = `Corrected ${book.title}`
  await edit(renamed, corrected, false)
  await expect.poll(info).toMatchObject({ title: corrected, publicStatus: 'rejected', status: 'have-read', createdAt: original.createdAt })
  await page.reload()
  await expect(card(corrected)).toBeVisible()

  await card(corrected).hover()
  await card(corrected).locator('.edit-btn').click()
  await page.locator('#edit-book-title').fill('Unsaved draft')
  await patch({ title: 'Saved elsewhere' })
  const conflict = page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === 'PATCH')
  await page.getByRole('dialog').getByRole('button', { name: 'Сохранить', exact: true }).click()
  expect((await conflict).status()).toBe(409)
  await expect(page.locator('#edit-book-title')).toHaveValue('Unsaved draft')
  await expect.poll(info).toMatchObject({ title: 'Saved elsewhere' })
})
