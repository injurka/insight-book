import { expect, loginAsAdmin, openAsAdmin, test } from '../fixtures'

test.describe('auth', () => {
  test('неавторизованный пользователь редиректится на /sign-in', async ({ page }) => {
    await page.goto('/dictionary')

    await expect(page).toHaveURL(/\/sign-in$/)
  })

  test('логин admin/admin → редирект на главную с библиотекой', async ({ page }) => {
    await loginAsAdmin(page)

    await page.waitForURL(url => new URL(url).pathname === '/')
    await expect(page.locator('.library-view')).toBeVisible()
  })

  test('F5 в личной библиотеке сохраняет вход при медленном восстановлении сессии', async ({ page }) => {
    await openAsAdmin(page)
    const booksTab = page.getByRole('button', { name: 'Книги и документы', exact: true })
    await booksTab.click()
    await expect(page).toHaveURL(/\?view=books$/)
    await page.route(/\/api\/auth\/session\/refresh$/, async (route) => {
      await new Promise(resolve => setTimeout(resolve, 750))
      await route.continue()
    })

    const booksResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/books')
    await page.reload()

    expect((await booksResponse).status()).toBe(200)
    await expect(page).toHaveURL(/\?view=books$/)
    await expect(booksTab).toHaveAttribute('aria-current', 'page')
  })

  test('выход из аккаунта → снова /sign-in', async ({ page }) => {
    await openAsAdmin(page)
    await page.waitForURL(url => new URL(url).pathname === '/')
    await expect(page.locator('.library-view')).toBeVisible()

    // Меню аккаунта в global-actions (иконка mdi:account-circle-outline)
    await page.locator('.global-actions button').last().click()
    await page.getByRole('button', { name: 'Выйти' }).click()

    await expect(page).toHaveURL(/\/sign-in$/)
    const token = await page.evaluate(() => localStorage.getItem('insight_token'))
    expect(token).toBeNull()
  })
})
