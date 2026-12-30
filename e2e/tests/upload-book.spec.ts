import type { Page } from '@playwright/test'
import path from 'node:path'
import { expect, openAsAdmin, test, trackUploadedBook } from '../fixtures'

/**
 * Путь «Добавление книги» через UploadBookModal (вкладка «Готовый файл»).
 *
 * Фикстуры генерируются скриптом `e2e/assets/generate-book-fixtures.py`
 * (минимальный валидный EPUB под серверный парсер epub.service.ts: mimetype,
 * META-INF/container.xml, OPF с dc:title/dc:creator/dc:language + cover,
 * две xhtml-главы; и минимальный FB2 под fb2.service.ts).
 *
 * Обработка книги на сервере СИНХРОННАЯ (book-upload.service.ts ждёт воркер),
 * поэтому книга готова сразу в ответе POST /api/books/upload — ожидания
 * processStatus 'processing' -> 'ready' не требуется (в схеме БД такого поля нет).
 */
const ASSETS = path.resolve(import.meta.dirname, '../assets')

const EPUB_FILE = path.join(ASSETS, 'upload-book-e2e.epub')
const EPUB_TITLE = 'E2E Upload Autotest Book'
const EPUB_AUTHOR = 'E2E Author'

const FB2_FILE = path.join(ASSETS, 'upload-book-e2e.fb2')
const FB2_TITLE = 'E2E Upload Autotest FB2'
const FB2_AUTHOR = 'E2E FB2 Author'

async function openLibrary(page: Page) {
  await openAsAdmin(page)
  await page.waitForURL(url => new URL(url).pathname === '/')
  await expect(page.locator('.library-view')).toBeVisible()
}

async function openUploadModal(page: Page) {
  await page.getByRole('button', { name: 'Добавить', exact: true }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Добавление книги' })
  await expect(dialog).toBeVisible()
  return dialog
}

function bookCard(page: Page, title: string) {
  return page.locator('.books-grid .book-card', { has: page.locator('h2.title', { hasText: title }) })
}

test.describe('добавление книги (upload)', () => {
  test('EPUB: загрузка → книга с title/author/обложкой появляется в библиотеке → переход на /book/:id', async ({ page }) => {
    await openLibrary(page)
    const dialog = await openUploadModal(page)

    // Вкладка «Готовый файл» активна по умолчанию, dropzone нет — только скрытый input
    const uploadResponse = page.waitForResponse(
      resp => resp.url().includes('/api/books/upload') && resp.request().method() === 'POST',
    )
    await dialog.locator('input[type="file"][accept*=".epub"]').setInputFiles(EPUB_FILE)

    // Состояние «Подождите, идет загрузка...» может промелькнуть — не ждём его явно
    const response = await uploadResponse
    expect(response.status()).toBe(200)
    const body = await response.json()
    trackUploadedBook(body.book.id)

    // Модалка закрылась, toast об успехе
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Книга успешно добавлена')).toBeVisible()

    // Книга в сетке с метаданными из EPUB
    const card = bookCard(page, EPUB_TITLE)
    await expect(card).toBeVisible()
    await expect(card.locator('.author')).toHaveText(EPUB_AUTHOR)
    await expect(card.locator('.lang-badge')).toHaveText('EN')

    // Обложка извлечена из EPUB (cover.png через <meta name="cover">)
    await expect(card.locator('img.real-image')).toBeVisible()

    // Краевая проверка контракта: сервер вернул корректные метаданные
    expect(body.success).toBe(true)
    expect(body.book.title).toBe(EPUB_TITLE)
    expect(body.book.author).toBe(EPUB_AUTHOR)
    expect(body.book.totalPages).toBeGreaterThan(0)

    // Клик по карточке ведёт на страницу книги
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/book/${body.book.id}`))
  })

  test('FB2: загрузка → книга с title/author из FictionBook появляется в библиотеке', async ({ page }) => {
    await openLibrary(page)
    const dialog = await openUploadModal(page)

    const uploadResponse = page.waitForResponse(
      resp => resp.url().includes('/api/books/upload') && resp.request().method() === 'POST',
    )
    await dialog.locator('input[type="file"][accept*=".fb2"]').setInputFiles(FB2_FILE)

    const response = await uploadResponse
    expect(response.status()).toBe(200)
    const body = await response.json()
    trackUploadedBook(body.book.id)
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Книга успешно добавлена')).toBeVisible()

    expect(body.book.title).toBe(FB2_TITLE)
    expect(body.book.author).toBe(FB2_AUTHOR)
    expect(body.book.totalPages).toBeGreaterThan(0)

    const card = bookCard(page, FB2_TITLE)
    await expect(card).toBeVisible()
    await expect(card.locator('.author')).toHaveText(FB2_AUTHOR)
  })
})

test('mobile upload remains available with filters collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await openLibrary(page)
  const header = page.locator('.library-header')
  for (const width of [360, 390, 768, 1366, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(header.getByRole('button', { name: 'Добавить', exact: true })).toBeVisible()
    await expect.poll(() => header.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(header.locator('.mobile-filter-btn')).toHaveAttribute('aria-expanded', 'false')
  await openUploadModal(page)
})
