import { cleanupEnglishWords, expect, openAsAdmin, test, trackDictionaryDeck } from '../fixtures'
import { E2E_SERVER_URL, uploadBookViaApi } from './reader-ai.helpers'

cleanupEnglishWords('quixotic', 'surprised')

test('reader saves a word and adds a book encounter to an existing card', async ({ page, request }) => {
  const { book, token } = await uploadBookViaApi(request, 'Encounter journal')
  const { book: anotherBook } = await uploadBookViaApi(request, 'Another encounter journal')
  const headers = { Authorization: `Bearer ${token}` }
  const sentence = 'His quixotic plan surprised everyone in the village.'
  const deck = await request.post(`${E2E_SERVER_URL}/api/dictionary/decks`, { headers, data: { name: book.title, language: 'en' } })
  expect(deck.ok()).toBe(true)
  const { id: deckId } = await deck.json()
  trackDictionaryDeck(deckId)
  const seed = await request.post(`${E2E_SERVER_URL}/api/dictionary`, {
    headers,
    data: { word: 'quixotic', language: 'en', translation: 'существующий перевод', tags: 'пример', contextSentence: sentence, contextBookId: anotherBook.id },
  })
  expect(seed.ok()).toBe(true)

  async function getCard(word: string) {
    const response = await request.get(`${E2E_SERVER_URL}/api/dictionary/${word}?language=en`, { headers })
    expect(response.ok()).toBe(true)

    return response.json()
  }

  const before = await getCard('quixotic')
  await page.addInitScript(() => localStorage.setItem('global-auto-analyze-page', 'false'))
  await openAsAdmin(page)
  await page.route(/\/page\/\d+\/dict\?/, route => route.fulfill({ json: { pageDictionary: {} } }))
  await page.route(/\/api\/books\/\d+\/analyze(?:\?.*)?$/, route => route.fulfill({ json: { translation: 'машинный перевод' } }))
  await page.goto(`/reader?bookId=${book.id}`)

  const popover = page.locator('.word-popover')
  const savedStar = popover.getByRole('button', { name: 'Журнал встреч (Контекст)' })
  const newWord = page.locator('.reader-content .word[data-word="surprised"]').first()
  await newWord.click()
  await popover.getByRole('button', { name: 'Сохранить в словарь' }).click()
  const addCard = page.getByRole('dialog', { name: 'Добавить в словарь' })
  await expect(addCard.getByText(book.title, { exact: true })).toBeVisible()
  await addCard.getByRole('button', { name: 'Добавить', exact: true }).click()
  await expect(addCard).toBeHidden()
  expect(await getCard('surprised')).toMatchObject({ deckIds: [deckId] })
  await newWord.click()
  await expect(savedStar).toHaveClass(/is-saved-star/)
  await page.keyboard.press('Escape')

  const existingWord = page.locator('.reader-content .word[data-word="quixotic"]').first()
  await existingWord.click()
  await expect(savedStar).toHaveClass(/is-saved-star/)
  await savedStar.click()
  const journal = page.getByRole('dialog', { name: 'Журнал встреч (Контекст)' })
  await expect(journal.getByText('Слово уже в словаре.', { exact: false })).toBeVisible()
  await journal.getByRole('button', { name: 'Добавить встречу' }).click()
  await expect(journal).toBeHidden()
  const after = await getCard('quixotic')
  expect(after).toMatchObject({ ...before, encounters: expect.arrayContaining([expect.objectContaining({ bookId: book.id }), expect.objectContaining({ bookId: anotherBook.id })]) })
  expect(after.encounters).toHaveLength(2)

  await existingWord.click()
  await savedStar.click()
  await expect(journal.getByText('Этот отрывок из книги уже есть в журнале встреч.')).toBeVisible()
  await expect(journal.getByRole('button', { name: 'Добавить встречу' })).toHaveCount(0)
  await journal.getByRole('button', { name: 'Редактировать карточку' }).click()
  await expect(page.getByRole('dialog', { name: 'Редактировать карточку' })).toBeVisible()

  await page.goto('/')
  const bookCard = page.locator('.book-card').filter({ has: page.getByRole('heading', { name: book.title, exact: true }) })
  await bookCard.getByRole('button', { name: 'Редактировать' }).click()
  await page.getByRole('dialog', { name: 'Редактировать книгу' }).getByRole('button', { name: 'Удалить', exact: true }).click()
  await page.getByRole('dialog', { name: 'Удалить', exact: true }).getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(bookCard).toHaveCount(0)
  const lateEncounter = await request.post(`${E2E_SERVER_URL}/api/dictionary`, {
    headers,
    data: { word: 'quixotic', language: 'en', contextOnly: true, contextSentence: sentence, contextBookId: book.id },
  })
  expect(lateEncounter.status()).toBe(404)
  expect(await getCard('quixotic')).toEqual(before)
  expect(await getCard('surprised')).toMatchObject({ deckIds: [deckId], encounters: [] })
})
