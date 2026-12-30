import { expect, getAdminToken, openAsAdmin, test } from '../fixtures'
import { uploadEpubViaApi, ZETA_BOOK } from '../offline.helpers'

test('a retried note must not overwrite the next confirmed edit', async ({ context, page, request }) => {
  await openAsAdmin(page)
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  const headers = { Authorization: `Bearer ${await getAdminToken(request)}` }
  const quote = { bookId: book.id, text: `Concurrent quote #${book.id}`, pageNum: 1, color: '#fde047', note: 'before' }
  const created = await request.post('/api/highlights', { headers, data: quote })
  await expect(created).toBeOK()
  const { id } = await created.json()
  const path = `/api/highlights/${id}`
  const writes: string[] = []
  await page.goto('/notebook')
  const item = page.locator('.highlight-item').filter({ hasText: quote.text })
  async function edit(note: string, offline = false) {
    await item.getByRole('button', { name: 'Действия с цитатой' }).click()
    await page.getByRole('button', { name: 'Редактировать цитату' }).click()
    const dialog = page.getByRole('dialog', { name: 'Редактировать цитату' })
    await dialog.locator('.note-textarea').fill(note)
    if (offline)
      await context.setOffline(true)
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(item.locator('.highlight-note')).toContainText(note)
  }
  await edit('first offline', true)
  await page.route(url => url.pathname === path, async (route) => {
    if (route.request().method() === 'PUT') {
      writes.push(route.request().postDataJSON().note)
      if (writes.length === 1)
        return route.fulfill({ status: 503, headers: { 'Retry-After': '7' }, json: { message: 'busy' } })
    }
    await route.continue()
  })
  const failed = page.waitForResponse(r => new URL(r.url()).pathname === path && r.status() === 503)
  await context.setOffline(false)
  await failed
  const retryDue = Date.now() + 8000
  const confirmed = page.waitForResponse(r => new URL(r.url()).pathname === path && r.ok() && r.request().method() === 'PUT' && r.request().postDataJSON().note === 'second online')
  await edit('second online')
  await confirmed
  const readNote = async () => (await (await request.get('/api/highlights', { headers })).json()).find((h: { id: number }) => h.id === id)?.note
  expect(await readNote()).toBe('second online')
  // Let Retry-After expire even if the fix has already coalesced the pending write.
  await page.waitForTimeout(Math.max(0, retryDue - Date.now()))
  const persisted = await readNote()
  expect(writes.at(-1)).toBe('second online')
  await page.reload()
  await expect(item.locator('.highlight-note')).toContainText('second online', { timeout: 5000 })
  expect(persisted).toBe('second online')
})

test('two tabs editing difficulty and description preserve both fields', async ({ page, context, request }) => {
  await openAsAdmin(page)
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  const headers = { Authorization: `Bearer ${await getAdminToken(request)}` }
  const path = `/api/books/${book.id}`
  const stats = async () => (await (await request.get(path + '/info', { headers })).json()).stats
  await expect(await request.patch(path + '/stats', { headers, data: { difficulty: 'A1', description: 'before' } })).toBeOK()
  const second = await context.newPage()
  for (const tab of [page, second]) {
    await tab.goto('/book/' + book.id)
    await tab.locator('.edit-info-btn').click()
    await expect(tab.locator('#book-annotation')).toHaveValue('before')
  }
  await page.locator('#book-stats-form .kit-select-trigger').first().click()
  await page.getByRole('option', { name: 'B2', exact: true }).click()
  await second.locator('#book-annotation').fill('after')
  for (const tab of [page, second]) {
    const saved = tab.waitForResponse(r => new URL(r.url()).pathname === path + '/stats' && r.request().method() === 'PATCH')
    await tab.locator('button[form="book-stats-form"]').click()
    const response = await saved
    expect(response.ok()).toBe(true)
    const result = await stats()
    expect(result.difficulty).toBe('B2')
  }
  expect((await stats()).description).toContain('after')
})

test('an empty title cannot lock future edits', async ({ page }) => {
  await openAsAdmin(page)
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  const path = `/api/books/${book.id}`
  await page.goto('/?view=reading-now')
  const card = page.locator('.book-card').filter({ has: page.getByText(book.title, { exact: true }) })
  await card.hover()
  await card.locator('.edit-btn').click()
  const input = page.locator('#edit-book-title')
  const save = page.getByRole('dialog').getByRole('button', { name: 'Сохранить', exact: true })
  await input.fill('   ')
  await expect(save).toBeDisabled()
  await input.fill('Valid title')
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === 'PATCH')
  await save.click()
  expect((await saved).ok()).toBe(true)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.book-card').getByText('Valid title', { exact: true })).toBeVisible()
})
