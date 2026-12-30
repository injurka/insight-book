import { cleanupEnglishWords, expect, getAdminToken, openAsAdmin, test } from '../fixtures'
import { seedDictionaryWords } from './srs.helpers'

cleanupEnglishWords('Polish', 'polish')

test('отложенный повтор сохраняет последнюю правку и различает регистр карточек', async ({ page, context, request }) => {
  await seedDictionaryWords(request, [
    { word: 'Polish', translation: 'польский' },
    { word: 'polish', translation: 'полировать' },
  ])
  await openAsAdmin(page)
  await page.goto('/dictionary')

  const card = (word: string) => page.locator('.dict-item').filter({ has: page.getByText(word, { exact: true }) })
  const dialog = page.getByRole('dialog', { name: 'Редактировать карточку' })
  const editor = dialog.locator('.form-group').filter({ has: page.getByText('Перевод', { exact: true }) })

  async function edit(word: string, translation: string) {
    await card(word).getByTitle('Редактировать', { exact: true }).click()
    await editor.getByRole('button', { name: 'Редактировать', exact: true }).click()
    await editor.locator('textarea').fill(translation)
    await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(card(word)).toContainText(translation)
  }

  await expect(card('Polish')).toBeVisible()
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click()
  await context.setOffline(true)
  await edit('Polish', 'первая правка')
  await edit('polish', 'натереть до блеска')

  const sent: string[] = []
  await page.route(url => url.pathname === '/api/dictionary', async (route) => {
    if (route.request().method() !== 'POST')
      return route.continue()

    const { translation } = route.request().postDataJSON()
    sent.push(translation)

    if (sent.length === 1)
      return route.fulfill({ status: 503, headers: { 'Retry-After': '60' }, json: { message: 'Повторите позже' } })

    return route.continue()
  })
  const unavailable = page.waitForResponse(response => response.status() === 503 && new URL(response.url()).pathname === '/api/dictionary')
  await context.setOffline(false)
  await unavailable
  await edit('Polish', 'последняя правка')

  const headers = { Authorization: `Bearer ${await getAdminToken(request)}` }
  async function translationOf(word: string) {
    const response = await request.get(`/api/dictionary/${word}?language=en&targetLang=ru`, { headers })
    expect(response.ok()).toBe(true)

    return (await response.json()).translation
  }

  await expect.poll(() => translationOf('Polish')).toBe('последняя правка')
  await expect.poll(() => translationOf('polish')).toBe('натереть до блеска')
  expect(sent).toEqual(['первая правка', 'последняя правка', 'натереть до блеска'])
  await page.reload()
  await expect(card('Polish')).toContainText('последняя правка')
  await expect(card('polish')).toContainText('натереть до блеска')
})
