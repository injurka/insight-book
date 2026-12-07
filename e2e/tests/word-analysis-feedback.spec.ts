import { createHash } from 'node:crypto'
import { ADMIN_CREDENTIALS, expect, test } from '../fixtures'
import { buildMinimalEpub, E2E_SERVER_URL } from './reader-ai.helpers'

const credentials = { login: 'feedback-reader', password: 'feedback-test-password' }
const analysis = {
  transcription: 'kwɪkˈsɒtɪk',
  translation: 'непрактично-романтичный',
  grammarRules: [],
  vocabulary: [],
}
const feedbackPath = '/api/llm/word-analysis/feedback'
const adminPath = '/api/admin/word-analysis-feedback'

test('оценка разбора в узкой карточке меняется, запоминается и снимается', async ({ page, request }) => {
  const adminLogin = await request.post(`${E2E_SERVER_URL}/api/auth/login`, { data: ADMIN_CREDENTIALS })
  expect(adminLogin.ok()).toBe(true)
  const adminHeaders = { Authorization: `Bearer ${(await adminLogin.json()).token}` }
  const created = await request.post(`${E2E_SERVER_URL}/api/admin/users`, {
    headers: adminHeaders,
    data: { username: credentials.login, password: credentials.password, role: 'user' },
  })
  expect(created.ok()).toBe(true)
  const login = await request.post(`${E2E_SERVER_URL}/api/auth/login`, { data: credentials })
  expect(login.ok()).toBe(true)
  const headers = { Authorization: `Bearer ${(await login.json()).token}` }
  const upload = await request.post(`${E2E_SERVER_URL}/api/books/upload`, {
    headers,
    multipart: { file: { name: 'feedback.epub', mimeType: 'application/epub+zip', buffer: buildMinimalEpub('Feedback') } },
  })
  expect(upload.ok()).toBe(true)
  const { book } = await upload.json()
  const revision = createHash('sha256').update(JSON.stringify(analysis)).digest('hex')
  const target = { word: 'quixotic', language: 'en', targetLanguage: 'ru', revision }

  const missing = await request.get(`${E2E_SERVER_URL}${feedbackPath}`, {
    headers,
    params: { ...target, targetLang: 'ru' },
  })
  expect(missing.ok()).toBe(true)
  expect(await missing.json()).toEqual({ available: false })
  const denied = await request.get(`${E2E_SERVER_URL}${adminPath}?page=1`, { headers })
  expect(denied.status()).toBe(403)
  const empty = await request.get(`${E2E_SERVER_URL}${adminPath}?page=1`, { headers: adminHeaders })
  expect(empty.ok()).toBe(true)
  expect(await empty.json()).toMatchObject({
    data: [],
    total: 0,
    overview: { reasons: { meaning: 0, pronunciation: 0, explanation: 0 } },
  })
  const invalidReason = await request.patch(`${E2E_SERVER_URL}${feedbackPath}`, {
    headers,
    data: { ...target, reason: 'other' },
  })
  expect(invalidReason.status()).toBe(400)

  const session = await page.request.post('/api/auth/session/upgrade', { headers })
  expect(session.ok()).toBe(true)
  await page.addInitScript(() => {
    localStorage.setItem('global-auto-analyze-page', 'false')
    localStorage.setItem('insight_auth_active', '1')
  })
  await page.setViewportSize({ width: 375, height: 780 })
  await page.route(/\/api\/books\/\d+\/analyze(?:\?.*)?$/, route => route.fulfill({ json: analysis }))

  let vote: 'up' | 'down' | null = null
  let reason: string | null = null
  await page.route(/\/api\/llm\/word-analysis\/feedback(?:\?.*)?$/, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON()
      expect(body).toMatchObject(target)
      vote = body.vote
      reason = null
    }
    else if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON()
      expect(body).toMatchObject(target)
      expect(vote).toBe('down')
      reason = body.reason
    }
    else {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('revision')).toBe(revision)
    }

    await route.fulfill({ json: { available: true, vote, ...(reason ? { reason } : {}) } })
  })

  await page.goto(`/reader?bookId=${book.id}`)
  const word = page.locator('.reader-content .word[data-word="quixotic"]').first()
  const popover = page.locator('.word-popover')
  const more = popover.getByRole('button', { name: 'Ещё', exact: true })
  const menu = page.locator('.word-popover-menu')
  const good = menu.getByRole('button', { name: 'Хорошо', exact: true })
  const poor = menu.getByRole('button', { name: 'Плохо', exact: true })
  await word.click()
  await expect(more).toBeVisible()
  const starBox = await popover.getByRole('button', { name: 'Сохранить в словарь' }).boundingBox()
  const moreBox = await more.boundingBox()
  expect(moreBox?.width).toBe(starBox?.width)
  expect(moreBox?.height).toBe(starBox?.height)
  const cardBox = await popover.boundingBox()

  await more.click()
  await expect(menu.getByRole('menuitem', { name: /Перегенерировать/ })).toHaveCount(0)
  await expect(good).toBeEnabled()
  await expect(poor).toBeInViewport()
  expect(await popover.boundingBox()).toEqual(cardBox)
  await poor.focus()
  await page.keyboard.press('Escape')
  await expect(poor).toBeHidden()
  await expect(more).toBeFocused()

  await more.click()
  const actionOffset = await more.evaluate(el => (el as HTMLElement).offsetLeft)
  await poor.click()
  await expect.poll(() => vote).toBe('down')
  const reasons = popover.getByRole('group', { name: 'Что не так?' })
  const meaning = popover.getByRole('button', { name: 'Не тот смысл' })
  const pronunciation = popover.getByRole('button', { name: 'Произношение' })
  await expect(meaning).toBeInViewport()
  await expect(pronunciation).toBeInViewport()
  await expect(popover.getByRole('button', { name: 'Объяснение' })).toBeInViewport()
  expect((await reasons.boundingBox())?.height).toBeLessThan(110)
  expect(await more.evaluate(el => (el as HTMLElement).offsetLeft)).toBe(actionOffset)
  const skip = popover.getByRole('button', { name: 'Пропустить' })
  await expect(skip).toBeInViewport()
  await skip.click()
  expect(reason).toBeNull()
  await expect(more).toBeFocused()
  await more.click()
  await expect(poor).toHaveAttribute('aria-pressed', 'true')
  await menu.getByRole('button', { name: 'Уточнить причину' }).click()
  await meaning.click()
  await expect.poll(() => reason).toBe('meaning')
  await expect(more).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await word.click()
  await more.click()
  await expect(poor).toHaveAttribute('aria-pressed', 'true')
  await menu.getByRole('button', { name: 'Уточнить причину' }).click()
  await expect(meaning).toHaveAttribute('aria-pressed', 'true')
  await pronunciation.click()
  await expect.poll(() => reason).toBe('pronunciation')
  await expect(more).toBeFocused()
  await more.click()
  await good.click()
  await expect.poll(() => vote).toBe('up')
  expect(reason).toBeNull()
  await more.click()
  await expect(good).toHaveAttribute('aria-pressed', 'true')
  await good.click()
  await expect.poll(() => vote).toBeNull()
  await more.click()
  await expect(good).toHaveAttribute('aria-pressed', 'false')
  await expect(poor).toHaveAttribute('aria-pressed', 'false')
})
