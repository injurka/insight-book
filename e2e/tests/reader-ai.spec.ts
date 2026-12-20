import type { Page } from '@playwright/test'
import { cleanupEnglishWords, expect, test } from '../fixtures'
import { E2E_SERVER_URL, uploadBookViaApi } from './reader-ai.helpers'

cleanupEnglishWords('quixotic')

const BOOK_TITLE = 'E2E Reader AI Book'

let bookId: number
let adminToken: string

/** Реалистичный ответ LLM в формате LlmAnalysis, зависящий от запрошенного текста */
function mockAnalyzeRoute(page: Page) {
  return page.route(/\/api\/books\/\d+\/analyze(\?.*)?$/, async (route) => {
    const body = route.request().postDataJSON() as { sentence?: string, type?: 'sentence' | 'word' }
    const text = body.sentence || ''

    if (body.type === 'word') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          transcription: 'kwɪkˈsɒtɪk',
          translation: `RU-WORD: ${text} — квихотский, непрактично-романтичный`,
          grammarRules: [],
          vocabulary: [
            { word: text, transcription: 'kwɪkˈsɒtɪk', meaning: 'квихотский', usageInContext: '' },
          ],
        }),
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        transcription: '',
        translation: `RU-SENT: ${text}`,
        grammarRules: [
          {
            pattern: 'Past Simple',
            explanation: 'Действие завершилось в прошлом.',
            example: 'His plan surprised everyone.',
          },
        ],
        vocabulary: [
          { word: 'quixotic', transcription: 'kwɪkˈsɒtɪk', meaning: 'квихотский', usageInContext: text },
        ],
      }),
    })
  })
}

async function apiGet(request: any, token: string, path: string) {
  const res = await request.get(`${E2E_SERVER_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  return res.json()
}

test.describe('reader-ai: чтение и ИИ-анализ', () => {
  test.beforeAll(async ({ request }) => {
    const { book, token } = await uploadBookViaApi(request, BOOK_TITLE)
    bookId = book.id
    adminToken = token
  })

  test.beforeEach(async ({ page }) => {
    await mockAnalyzeRoute(page)
    // Создаём браузерную HttpOnly refresh-сессию через /api/auth/session/upgrade
    // по Bearer-токену из beforeAll (UI-логин покрыт в auth.spec.ts; так избегаем
    // rate-limit 5 req/min на /api/auth/login и не полагаемся на localStorage).
    const upgradeRes = await page.request.post('/api/auth/session/upgrade', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    if (!upgradeRes.ok())
      throw new Error(`E2E session upgrade failed: ${upgradeRes.status()} ${await upgradeRes.text()}`)

    await page.addInitScript(() => {
      localStorage.setItem('global-auto-analyze-page', 'false')

      if (!sessionStorage.getItem('insight_e2e_session_initialized')) {
        localStorage.setItem('insight_auth_active', '1')
        sessionStorage.setItem('insight_e2e_session_initialized', '1')
      }
    })
    await page.goto(`/reader?bookId=${bookId}`)
    // ждём готовности страницы ридера: токенизированные слова
    await expect(page.locator('.reader-content .word').first()).toBeVisible()
  })

  test('админ обновляет кеш разбора слова и сохраняет новый перевод в словарь', async ({ page, request }) => {
    await page.route(/\/api\/llm\/word-analysis\/feedback(?:\?.*)?$/, async (route) => {
      if (route.request().method() === 'PUT') {
        expect(route.request().postDataJSON()).toMatchObject({ word: 'quixotic', vote: 'down' })
        await route.fulfill({ json: { available: true, vote: 'down' } })
        return
      }

      await route.fulfill({ json: { available: true, vote: null } })
    })
    await page.route(/\/api\/llm\/word-analysis\/regenerate(?:\?.*)?$/, async (route) => {
      expect(route.request().postDataJSON()).toEqual({ word: 'quixotic', language: 'en', targetLanguage: 'ru' })
      await route.fulfill({
        json: { translation: 'романтик', transcription: 'kwɪkˈsɒtɪk', grammarRules: [], vocabulary: [] },
      })
    })

    const word = page.locator('.reader-content .word[data-word="quixotic"]').first()
    await word.click()
    const popover = page.locator('.word-popover')
    await expect(popover).toBeVisible()
    await expect(popover.locator('.translation')).toContainText('RU-WORD: quixotic')

    const more = popover.getByRole('button', { name: 'Ещё', exact: true })
    const menu = page.locator('.word-popover-menu')
    const regenerate = menu.getByRole('menuitem', { name: 'Перегенерировать' })
    const poor = menu.getByRole('button', { name: 'Плохо', exact: true })
    await more.click()
    await expect(regenerate).toBeVisible()
    const voteSaved = page.waitForResponse(response => response.url().includes('/word-analysis/feedback') && response.request().method() === 'PUT')
    await poor.click()
    expect((await voteSaved).ok()).toBe(true)
    await more.click()
    await expect(poor).toHaveAttribute('aria-pressed', 'true')
    await regenerate.click()
    await expect(popover.locator('.translation')).toHaveText('романтик')
    await more.click()
    await expect(poor).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Escape')

    await page.keyboard.press('Escape')
    await expect(popover).toBeHidden()
    await word.click()
    await expect(popover.locator('.translation')).toHaveText('романтик')

    await popover.getByRole('button', { name: 'Сохранить в словарь' }).click()
    const dialog = page.locator('.dialog-root', { hasText: 'Добавить в словарь' })
    await expect(dialog.locator('h3.dict-word')).toHaveText('quixotic')
    await expect(dialog.locator('.preview-box').first()).toContainText('романтик')

    await dialog.getByRole('button', { name: 'Добавить', exact: true }).click()
    await expect(dialog).toBeHidden()

    await expect
      .poll(async () => {
        const dict = await apiGet(request, adminToken, '/api/dictionary')
        return dict.some((item: any) => item.word === 'quixotic')
      })
      .toBe(true)
  })

  test('выделение фразы → SelectionTooltip → «Разбор» → сайдбар → QuoteModal сохраняет цитату', async ({ page, request }) => {
    // 1. Программно выделяем фразу «ancient book» внутри .js-tooltip-selectable
    //    (drag-выделение мышью по span.word нестабильно; selectionchange — тот же триггер,
    //    что и у реального пользователя)
    await page.evaluate(() => {
      const sentence = Array.from(document.querySelectorAll('.reader-content .sentence'))
        .find(el => el.textContent?.includes('ancient book')) as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(sentence)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })

    // 2. Появился SelectionTooltip → клик «Разбор»
    const tooltip = page.locator('.selection-tooltip')
    await expect(tooltip).toBeVisible()
    await tooltip.getByRole('button', { name: 'Разбор', exact: true }).click()

    // 3. Сайдбар SentenceAnalysis: перевод и грамматика из мок-ответа
    await expect(page.locator('.translation-text')).toContainText('RU-SENT:')
    await expect(page.locator('.grammar-card .rule-pattern').first()).toHaveText('Past Simple')
    await expect(page.locator('.grammar-card .rule-exp').first()).toContainText('в прошлом')

    // 4. Кнопка-закладка в сайдбаре → QuoteModal → сохранить цитату (без заполнения заметки: note: null)
    await page.locator('.sentence-actions .action-btn').nth(1).click()
    const quoteModal = page.locator('.save-quote-content')
    await expect(quoteModal).toBeVisible()

    await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(quoteModal).toBeHidden()

    // 5. Цитата сохранена на сервере
    await expect
      .poll(async () => {
        const highlights = await apiGet(request, adminToken, `/api/highlights?bookId=${bookId}`)
        return highlights.some((h: any) => String(h.text).includes('ancient book'))
      })
      .toBe(true)
  })

  test('long-press по предложению → сайдбар SentenceAnalysis с переводом и грамматикой', async ({ page }) => {
    const sentence = page.locator('.reader-content .sentence', { hasText: 'luminous moon' })
    // Скроллим ридер вниз: верхние строки перекрыты плавающей шапкой ридера,
    // и mousedown уходил бы в шапку, а не в .sentence. Заодно шапка прячется при скролле.
    await page.locator('.reader-view').evaluate(el => el.scrollTo({ top: 200 }))
    // Long-press: handleSentenceAnalysis срабатывает по таймеру 500ms после pointerdown.
    // Координаты берём у слова внутри предложения: центр самой .sentence может
    // попасть в межстрочный зазор <p>, и mousedown уйдёт мимо .sentence.
    const word = sentence.locator('.word[data-word="luminous"]')
    const box = await word.boundingBox()
    if (!box)
      throw new Error('Sentence word not found in reader')

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(700)
    await page.mouse.up()

    // Сайдбар с результатом анализа (мок /analyze)
    await expect(page.locator('.original-sentence')).toContainText('luminous moon')
    await expect(page.locator('.translation-text')).toContainText('RU-SENT: The luminous moon')
    await expect(page.locator('.grammar-card .rule-pattern').first()).toHaveText('Past Simple')
  })
})
