import { expect, getAdminToken, openAsAdmin, test } from '../fixtures'
import { uploadEpubViaApi, ZETA_BOOK } from '../offline.helpers'

test('editing a quote offline preserves its book, text and page after replay', async ({ context, page, request }) => {
  await openAsAdmin(page)
  const book = await uploadEpubViaApi(page, ZETA_BOOK, true)
  const headers = { Authorization: `Bearer ${await getAdminToken(request)}` }
  const quote = { bookId: book.id, text: 'Offline notebook quote', pageNum: 2, color: '#fde047', note: 'before' }
  const created = await request.post('/api/highlights', { headers, data: quote })
  await expect(created).toBeOK()
  const { id } = await created.json()

  await page.goto('/notebook')
  const group = page.locator('.book-group').filter({ hasText: book.title })
  const item = group.locator('.highlight-item').filter({ hasText: quote.text })
  await item.getByRole('button', { name: 'Действия с цитатой' }).click()
  await page.getByRole('button', { name: 'Редактировать цитату' }).click()
  const dialog = page.getByRole('dialog', { name: 'Редактировать цитату' })
  await dialog.locator('.note-textarea').fill('offline edit')
  await context.setOffline(true)
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(item.locator('.highlight-note')).toContainText('offline edit')
  await expect(item.locator('.page-badge')).toContainText('2')

  const replay = page.waitForResponse(response => new URL(response.url()).pathname === `/api/highlights/${id}` && response.request().method() === 'PUT')
  await context.setOffline(false)
  const saved = await replay
  expect(saved.ok()).toBe(true)
  expect(saved.request().postDataJSON()).toEqual({ note: 'offline edit' })
  await page.reload()
  await expect(item.locator('.highlight-note')).toContainText('offline edit')
  await expect(item.locator('.page-badge')).toContainText('2')
})
