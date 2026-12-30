import { cleanupEnglishWords, expect, openAsAdmin, test } from '../fixtures'
import { seedDictionaryWords } from './srs.helpers'

cleanupEnglishWords('contextual')

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('book context stays collapsed when the card details finish loading', async ({ page, request }) => {
  const word = 'contextual'
  const sentence = 'The meaning becomes clear in context.'
  await seedDictionaryWords(request, [{ word, translation: 'контекстный' }])
  await openAsAdmin(page)

  const detailsResponse = Promise.withResolvers<void>()
  await page.route(url => url.pathname === `/api/dictionary/${word}`, async (route) => {
    const response = await route.fetch()
    const item = await response.json()
    await detailsResponse.promise
    await route.fulfill({
      response,
      json: {
        ...item,
        encounters: [{ id: 1, wordId: item.id, sentence, createdAt: item.createdAt, book: { title: 'Sample book' } }],
      },
    })
  })

  await page.goto('/dictionary')
  const card = page.getByText(word, { exact: true })
  await card.click()

  const dialog = page.getByRole('dialog', { name: 'Подробности карточки' })
  const toggle = dialog.getByRole('button', { name: 'Контекст из книг' })
  const example = dialog.getByText(sentence, { exact: true })
  await expect(toggle).toBeVisible()
  await expect(toggle).toBeDisabled()
  const heightWhileLoading = await dialog.evaluate((element: HTMLElement) => element.offsetHeight)

  detailsResponse.resolve()
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(example).toHaveCount(0)
  expect(await dialog.evaluate((element: HTMLElement) => element.offsetHeight)).toBe(heightWhileLoading)

  await toggle.press('Enter')
  await expect(example).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(example).toHaveCount(0)

  await toggle.click()
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).last().click()
  await expect(dialog).toBeHidden()
  await card.click()
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(example).toHaveCount(0)
})
