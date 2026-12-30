import { expect, openAsAdmin, test } from '../fixtures'
import { OMEGA_BOOK, uploadEpubViaApi, ZETA_BOOK } from '../offline.helpers'

// This suite exercises IndexedDB in a live SPA. release-smoke.spec.ts also
// covers a full offline restart with the production service worker.
test.describe('offline', () => {
  test('закэшированная книга читается в оффлайне из локального кэша', async ({ page, context }) => {
    await openAsAdmin(page)
    await page.waitForURL(url => new URL(url).pathname === '/')

    // Загружаем тестовую книгу через API
    const book = await uploadEpubViaApi(page, ZETA_BOOK, true)

    // Открываем страницу книги через библиотеку
    await page.goto('/?view=books')
    await expect(page.getByRole('heading', { name: 'Книги и документы', exact: true })).toBeVisible()
    const card = page.locator('.book-card', { has: page.getByText(book.title, { exact: true }) })
    await expect(card).toBeVisible()
    await card.locator('.open-book').click()
    await expect(page).toHaveURL(new RegExp(`/book/${book.id}$`))

    // Кэшируем книгу: «Кэшировать» → «Начать»
    await page.getByRole('button', { name: 'Кэшировать', exact: true }).click()
    await page.getByRole('button', { name: 'Начать', exact: true }).click()

    // Ждём завершения синка
    await expect(page.getByText('Успешно завершено!')).toBeVisible({ timeout: 60_000 })
    // «Закрыть» в футере диалога (в шапке диалога тоже есть кнопка с aria-label «Закрыть»)
    await page.locator('.dialog-footer').getByRole('button', { name: 'Закрыть' }).click()

    // Открываем книгу онлайн (через «Начать чтение» проставляется currentPage,
    // иначе оффлайн-клик по кнопке упирается в сетевой startReadingPublicBook)
    const readBtn = page.getByRole('button', { name: /Начать чтение|Продолжить чтение/ })
    await readBtn.click()
    await expect(page).toHaveURL(/\/reader/)
    await expect(page.locator('.reader-content').first()).toContainText(ZETA_BOOK.marker, { timeout: 15_000 })

    // Уходим в оффлайн (без перезагрузки — см. комментарий к describe)
    await context.setOffline(true)

    // SPA-навигация оффлайн: ридер → инфо о книге → библиотека → снова книга
    await page.locator('.reader-header button').first().click()
    await expect(page).toHaveURL(new RegExp(`/book/${book.id}$`))

    await page.locator('.page-header button').first().click()
    await expect(page).toHaveURL(url => new URL(url).pathname === '/')
    const offlineCard = page.locator('.book-card', { has: page.getByText(book.title, { exact: true }) })
    await expect(offlineCard).toBeVisible()

    await offlineCard.locator('.open-book').click()
    await expect(page).toHaveURL(new RegExp(`/book/${book.id}$`))
    await expect(page.getByRole('heading', { name: book.title, exact: true })).toBeVisible()

    // Открываем книгу — контент рендерится из оффлайн-кэша
    await page.getByRole('button', { name: /Начать чтение|Продолжить чтение/ }).click()
    await expect(page).toHaveURL(/\/reader/)
    await expect(page.locator('.reader-content').first()).toContainText(ZETA_BOOK.marker, { timeout: 15_000 })
  })

  test('некэшированная страница в оффлайне показывает ошибку, а не контент', async ({ page, context }) => {
    await openAsAdmin(page)
    await page.waitForURL(url => new URL(url).pathname === '/')

    // Книга из 2 страниц (контент > PAGE_SIZE_CHARS на сервере)
    const book = await uploadEpubViaApi(page, OMEGA_BOOK, true)

    await page.goto('/?view=books')
    await expect(page.getByRole('heading', { name: 'Книги и документы', exact: true })).toBeVisible()
    const card = page.locator('.book-card', { has: page.getByText(book.title, { exact: true }) })
    await expect(card).toBeVisible()
    await card.locator('.open-book').click()
    await expect(page).toHaveURL(new RegExp(`/book/${book.id}$`))

    // Открываем страницу 1 онлайн (она попадёт в кэш при чтении), синк НЕ запускаем
    await page.getByRole('button', { name: /Начать чтение|Продолжить чтение/ }).click()
    await expect(page).toHaveURL(/\/reader/)
    await expect(page.locator('.reader-content').first()).toContainText(OMEGA_BOOK.marker, { timeout: 15_000 })

    // Оффлайн → переход на страницу 2, которая не была закэширована
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Вперед' }).click()

    // Пользователь видит понятную ошибку, контент 2-й страницы не отрендерен
    // (рядом может быть и общий тост «Проверьте подключение к интернету»)
    await expect(page.locator('.kit-toast-item--error', { hasText: 'Эта страница недоступна в оффлайн-режиме' }))
      .toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.reader-content').first()).toContainText(OMEGA_BOOK.marker)
    await expect(page.getByText(OMEGA_BOOK.markerPage2!, { exact: false })).toHaveCount(0)
  })
})
