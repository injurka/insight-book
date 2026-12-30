/* eslint-disable antfu/no-top-level-await */
import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { Elysia } from 'elysia'
import { activityRouter } from '../../../controllers/activity.controller'
import { dictionaryController } from '../../../controllers/dictionary.controller'
import { highlightRouter } from '../../../controllers/highlight.controller'
import { db } from '../../../db'
import * as schema from '../../../db/schema'
import { activityRepository } from '../../../repositories/activity.repository'
import { bookRepository } from '../../../repositories/book.repository'
import { dictionaryRepository } from '../../../repositories/dictionary.repository'
import { userRepository } from '../../../repositories/user.repository'
import { adminAnalyticsService } from '../../../services/admin-analytics.service'
import { authService } from '../../../services/auth.service'
import { bookService } from '../../../services/book.service'
import { checkAndResetLimits } from '../../../services/scheduler.service'
import { reserveTokens } from '../../../services/token-reservation'
import { trackConfiguredUsage } from '../../../services/token.service'
import { handleElysiaError } from '../../../utils/errors'
import { callLlmApi, callLlmJsonWithRetry } from '../../../utils/llm-api'
import { terminatePool } from '../../../workers/worker-client'

await migrate(db, { migrationsFolder: new URL('../../../db/migrations', import.meta.url).pathname })
await db.insert(schema.users).values({ id: 1, username: 'test', passwordHash: 'test' })
const app = new Elysia().onError(handleElysiaError).use(dictionaryController).use(highlightRouter).use(activityRouter).compile()

async function post(
  path: string,
  data: unknown,
  key = crypto.randomUUID() as string,
  status = 200,
) {
  const response = await app.handle(new Request(`http://localhost/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(data),
  }))
  const text = await response.text()
  assert.equal(response.status, status, `${path} ${text}`)

  return JSON.parse(text) as unknown
}

async function dictionary() {
  const card = {
    word: 'coffee',
    language: 'en',
    translation: 'кофе',
    tags: 'daily',
    transcription: 'A',
  }
  await post('dictionary/', card)
  await post('dictionary/', { ...card, notes: 'edited' })
  await post(
    'dictionary/?targetLang=en',
    card,
    'same-lang-0001',
    400,
  )
  const word = await db.query.userDictionary.findFirst()
  assert.ok(word)
  const yesterday = new Date(Date.now() - 86400000).toISOString()
  const grade = { wordId: word.id, grade: 3, reviewedAt: yesterday }

  for (let i = 0; i < 2; i++) {
    await post('dictionary/review', grade, 'lost-review-0001')
    await post('activity/heartbeat', { section: 'srs', seconds: 25, occurredAt: yesterday }, 'lost-beat-0001')
  }

  await post(
    'dictionary/review',
    { ...grade, wordId: 99999 },
    'missing-review-1',
    404,
  )
  await post(
    'dictionary/review',
    grade,
    'stale-review-0001',
    409,
  )
  await post(
    'dictionary/review',
    { ...grade, reviewedAt: new Date(Date.now() + 86400000).toISOString() },
    'future-review-0001',
    400,
  )
  const activity = await db.query.dailyActivity.findMany()
  const past = activity.find(row => row.date === yesterday.slice(0, 10))
  assert.equal(past?.srsSeconds, 25)
  assert.equal(past?.wordsReviewed, 1)
  assert.equal(activity.reduce((sum, row) => sum + row.wordsAdded, 0), 1)
  const payload = {
    rows: [{ 0: 'coffee', 1: '', 2: 'b' }, { 0: 'tea', 1: 'чай' }, { 0: 'tea', 1: '' }],
    mapping: { word: '0', translation: '1', tags: '2' },
    language: 'en',
  }
  assert.deepEqual(await post('dictionary/import', { ...payload, newDeckName: 'Import' }), { success: true, added: 1, updated: 0 })
  assert.deepEqual(await post('dictionary/import', payload), { success: true, added: 0, updated: 0 })
  const imports = await db.select().from(schema.importDiagnostics).where(eq(schema.importDiagnostics.kind, 'dictionary'))
  assert.equal(imports.length, 2)
  assert(imports.every(row => row.stage === 'done' && row.total === payload.rows.length && row.dbMs !== null))
  assert(!JSON.stringify(imports).includes('coffee'))
  const saved = await dictionaryRepository.getWordFromUserDictionary(
    'coffee',
    1,
    'ru',
    'en',
  )
  assert.equal(saved?.deckIds.length, 2)
  assert.equal(saved?.notes, 'edited')
  assert.equal(saved?.tags, 'daily')
  assert.equal(saved?.transcription, 'A')
  assert.equal(saved?.translation, 'кофе')
  assert.equal(saved?.reps, 1)
  assert.equal(saved?.lastReview, yesterday)
  assert.equal((await db.query.dailyActivity.findMany()).reduce((sum, row) => sum + row.wordsAdded, 0), 2)
  await post('dictionary/import', { language: 'zh', rows: [{ a: '茶' }, { a: '书' }], mapping: { word: 'a' } })
  const tea = await dictionaryRepository.getWordFromUserDictionary(
    '茶',
    1,
    'ru',
    'zh',
  )
  assert.ok(tea)
  await post('dictionary/', { word: '茶', language: 'zh', notes: 'manual' })
  await dictionaryRepository.fillImportedWord(1, { ...tea, updatedAt: 'previous' }, { translation: 'stale' })
  const changed = await dictionaryRepository.getWordById(tea.id, 1)
  assert.equal(changed?.notes, 'manual')
  assert.ok(!changed?.translation)
  assert.deepEqual(await post('dictionary/character-candidates', { language: 'zh', characters: '茶' }), [{ id: tea.id, word: '茶' }])
  const filter = {
    targetLang: 'ru',
    language: 'zh',
    search: '',
    decks: 'all',
    difficulties: 'all',
    statuses: 'all',
  }
  await post('dictionary/bulk/delete', { selection: { filter, excludedIds: [tea.id] }, wordIds: [] })
  assert.equal((await db.query.userDictionary.findMany()).length, 3)
  assert.ok(await dictionaryRepository.getWordById(tea.id, 1))
  const [first, second] = (await dictionaryRepository.getUserDictionaryPage(1, 'ru', { limit: 2, offset: 0 })).items
  const rest = await dictionaryRepository.getUserDictionaryPage(1, 'ru', { limit: 2, offset: 2, beforeId: second.id, beforeUpdatedAt: second.updatedAt })
  assert.equal(rest.items.length, 1)
  assert.ok(![first.id, second.id].includes(rest.items[0].id))
  const before = await db.query.userDictionary.findMany()
  await assert.rejects(dictionaryRepository.upsertClonedWords([{ userId: 1, word: 'rollback', language: 'en', targetLanguage: 'ru' }], 999999))
  assert.deepEqual(await db.query.userDictionary.findMany(), before)
}

async function reading() {
  const [book] = await db.insert(schema.books).values({
    userId: 1,
    title: 'Book',
    filePath: 'mock',
    language: 'en',
    totalPages: 1,
  }).returning()
  const bookId = book.id
  await db.insert(schema.bookPages).values({ bookId, pageNum: 1, content: '<p>你好。</p>' })

  const key = 'quote-retry-0001'
  const body = { bookId, text: 'Quote', pageNum: 1 }
  const [first, second] = await Promise.all([post('highlights/', body, key), post('highlights/', body, key)])
  assert.deepEqual(first, second)
  const [quote] = await db.query.highlights.findMany()
  await db.insert(schema.idempotencyKeys).values({
    userId: 1,
    method: 'POST',
    path: '/api/highlights',
    key,
    responseJson: JSON.stringify(first),
  })
  await db.update(schema.highlights).set({ note: 'edited' }).where(eq(schema.highlights.id, quote.id))
  assert.deepEqual(await post('highlights/', body, key), { ...quote, note: 'edited' })
  const mismatch = await post(
    'highlights/',
    { ...body, bookId: bookId + 1 },
    key,
    409,
  )
  assert.equal((mismatch as { code: string }).code, 'HIGHLIGHT_CREATION_CONFLICT')
  await db.delete(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.key, key))
  assert.deepEqual(await post('highlights/', body, key), { ...quote, note: 'edited' })
  assert.equal((await db.query.highlights.findMany()).length, 1)
  await db.delete(schema.highlights).where(eq(schema.highlights.id, quote.id))
  const deleted = await post(
    'highlights/',
    body,
    key,
    409,
  )
  assert.equal((deleted as { code: string }).code, 'HIGHLIGHT_DELETED')
  await post('highlights/', body, 'quote-retry-0002')
  assert.equal((await db.query.highlights.findMany()).length, 1)
  assert.equal(await bookRepository.upsertNlpCache(
    bookId,
    1,
    JSON.stringify({ content: 'old', nlpLanguage: 'en', nlpVersion: 1 }),
    'en',
  ), true)
  assert.equal(await bookRepository.saveAnalyzedStats(book, { totalWords: 12 }), true)
  await bookRepository.upsertBookStats(bookId, { description: 'manual' })
  assert.equal(await bookRepository.saveAnalyzedStats(book, { description: 'stale' }), false)
  const beforeLanguageChange = await bookRepository.findFirstBook(bookId)
  assert.ok(beforeLanguageChange)
  await bookService.updateBook(bookId, 1, { language: 'zh' })
  assert.equal(await bookRepository.saveAnalyzedStats(beforeLanguageChange, { totalWords: 12 }), false)
  const stats = await bookRepository.getBookStats(bookId)
  assert.equal(stats?.totalWords, 0)
  assert.equal(stats?.description, 'manual')
  assert.equal(await bookRepository.getNlpCache(bookId, 1), undefined)
  assert.equal(await bookRepository.upsertNlpCache(
    bookId,
    1,
    '{}',
    'en',
  ), false)
  const synced = await bookService.getPage(
    bookId,
    1,
    1,
    true,
    { url: '' },
  )
  assert.notEqual(synced.content, 'old')
  await assert.rejects(bookService.getPage(
    bookId,
    2,
    1,
    false,
    { url: '' },
  ), /Page not found/)
  const reads = async () => (await db.query.dailyActivity.findMany()).reduce((sum, row) => sum + row.pagesRead, 0)
  assert.equal(await reads(), 0)
  await bookService.getPage(
    bookId,
    1,
    1,
    false,
    { url: '' },
  )
  assert.equal(await reads(), 1)
}

async function tokens() {
  const dates = Array.from({ length: 10 }, (_, i) => new Date(Date.now() - 86400000 * i).toISOString().slice(0, 10))
  await db.insert(schema.tokenUsage).values(dates.map(date => ({
    date,
    userId: 1,
    model: 'test',
    action: 'demo',
    inputTokens: 500,
    outputTokens: 0,
  })))
  assert.equal((await activityRepository.getDailyTokenUsage(1, 'week')).length, 7)
  const user = await userRepository.updateUser(1, { tokenLimit: 100, usedTokens: 0, periodStart: `${dates[0]} 12:00:00` })
  assert.equal((await authService.getUserPayload(user)).usedTokens, 0)
  assert.equal((await userRepository.findById(1))?.usedTokens, 0)
  await userRepository.updateUser(1, { periodStart: `${dates[2]} 12:00:00` })
  const results = await Promise.allSettled([reserveTokens(1, 80), reserveTokens(1, 80)])
  const ok = results.filter(result => result.status === 'fulfilled')
  assert.equal(ok.length, 1)
  assert.equal(results.find(result => result.status === 'rejected')?.reason.code, 'TOKEN_LIMIT_EXCEEDED')
  await checkAndResetLimits()
  await trackConfiguredUsage(
    undefined,
    1,
    'demo',
    'test',
    20,
    10,
    undefined,
    undefined,
    undefined,
    ok[0].value,
  )
  assert.equal((await db.query.limitHistory.findFirst())?.usedTokens, 30)
  assert.equal((await userRepository.findById(1))?.usedTokens, 0)
  assert.equal((await db.query.tokenReservations.findMany()).length, 0)

  const original = globalThis.fetch
  const config = { url: 'https://provider.invalid/v1' }
  const billing = { userId: 1, action: 'demo' }
  let calls = 0
  globalThis.fetch = Object.assign(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { max_tokens: number }
    assert.ok(body.max_tokens > 0 && body.max_tokens < 500)
    calls++

    if (calls === 1)
      throw new DOMException('Aborted', 'AbortError')

    return Response.json({ choices: [{ message: { content: calls === 2 ? 'invalid' : '{"ok":true}' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } })
  }, { preconnect: original.preconnect })

  try {
    await userRepository.updateUser(1, { tokenLimit: 500 })
    const messages = [{ role: 'user' as const, content: 'demo' }]
    await assert.rejects(callLlmApi(
      'mock',
      messages,
      0,
      AbortSignal.timeout(2000),
      config,
      false,
      billing,
    ))
    assert.equal((await db.query.tokenReservations.findMany()).length, 0)
    await callLlmJsonWithRetry(
      'mock',
      messages,
      0,
      AbortSignal.timeout(2000),
      config,
      JSON.parse,
      billing,
    )
    assert.equal(calls, 3)
    assert.equal((await db.query.tokenReservations.findMany()).length, 0)
    assert.equal((await userRepository.findById(1))?.usedTokens, 20)
    const used = await db.select().from(schema.llmLogs).where(eq(schema.llmLogs.userId, 1))
    assert.equal(used.length, 3)
  }
  finally {
    globalThis.fetch = original
  }
}

async function analytics() {
  await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, 1))
  await db.insert(schema.users).values({ username: 'other', passwordHash: 'test', usedTokens: 200 })
  const list = (page: number) => adminAnalyticsService.listUsersWithAnalytics(1, { limit: 1, page, sortBy: 'usedTokens' })
  const first = await list(1)
  const second = await list(2)
  assert.equal(first.total, 2)
  assert.equal(first.data[0].username, 'other')
  assert.equal(first.data[0].wordsCount, 0)
  assert.equal(second.data[0].id, 1)
  assert.ok(second.data[0].wordsCount > 0)
  await adminAnalyticsService.getOverview(1)
  assert.deepEqual(await list(1), first)
  assert.deepEqual(await list(2), second)
  assert.equal((await list(3)).data.length, 0)
}

try {
  await dictionary()
  await reading()
  await tokens()
  await analytics()
}
finally {
  await terminatePool()
}
