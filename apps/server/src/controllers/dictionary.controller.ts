import {
  BulkWordActionRequestSchema,
  CreateDeckRequestSchema,
  DeepDiveRequestSchema,
  GenerateExamplesRequestSchema,
  ImportCsvRequestSchema,
  SrsReviewRequestSchema,
  UpsertUserDictRequestSchema,
} from '@injurka/insight-book-contracts'
import { Elysia, t } from 'elysia'
import { ERROR_CODES } from '../constants/error-codes'
import { bookDeckService } from '../services/book-deck/service'
import { getCachedChineseEntry } from '../services/chinese-lexical-cache.service'
import { dictionaryService } from '../services/dictionary.service'
import { observeImport } from '../services/import-diagnostics'
import { checkPronunciationAudio, generateDeepDiveQuiz, generateWordAutoFill, generateWordExamples } from '../services/llm.service'
import { authPlugin } from '../utils/auth'
import { cachePlugin } from '../utils/cache'
import { runText } from '../utils/device-text'
import { AppError, handleElysiaError } from '../utils/errors'
import { extractLlmConfig, normalizeLanguageCode, safeDecodeUriComponent } from '../utils/helpers'
import { withIdempotency } from '../utils/idempotency'

function reviewDeckId(value: string | undefined) {
  let deckId: number | 'none' | (number | 'none')[] | undefined

  if (value && value !== 'all') {
    if (value.includes(',')) {
      const parts = value.split(',')
      const parsed = parts
        .map(p => (p === 'none' ? 'none' : Number(p)))
        .filter(p => p === 'none' || !Number.isNaN(p as number)) as (number | 'none')[]

      if (parsed.length > 0)
        deckId = parsed
    }
    else if (value === 'none') {
      deckId = 'none'
    }
    else {
      const num = Number(value)

      if (!Number.isNaN(num))
        deckId = num
    }
  }

  return deckId
}

export const dictionaryController = new Elysia({ prefix: '/api/dictionary' })
  .use(authPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .post('/cached-chinese-entry', async ({ userId, body }) => ({
    entry: await getCachedChineseEntry(userId, body.text, body.targetLanguage),
  }), {
    cache: 'shortPrivate',
    body: t.Object({
      text: t.String({ minLength: 1, maxLength: 100 }),
      targetLanguage: t.Union([t.Literal('ru'), t.Literal('en'), t.Literal('zh')]),
    }),
  })
  .post('/book-deck/open', ({ userId, body, query }) =>
    bookDeckService.open(
      body.bookId,
      userId,
      normalizeLanguageCode(query.targetLang || 'ru'),
      body.restart,
    ), {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ bookId: t.Number({ minimum: 1, multipleOf: 1 }), restart: t.Optional(t.Boolean()) }),
  })
  .post('/book-deck/:id/generate', ({
    userId,
    params,
    body,
    query,
    request,
  }) =>
    runText(request, userId, config => bookDeckService.generate(
      params.id,
      body.word,
      userId,
      normalizeLanguageCode(query.targetLang || 'ru'),
      config,
      body.regenerate ?? false,
    )), {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ word: t.String({ minLength: 1, maxLength: 100 }), regenerate: t.Optional(t.Boolean()) }),
  })
  .post('/book-deck/:id/save', ({ userId, params, body, query }) =>
    bookDeckService.save(
      params.id,
      userId,
      normalizeLanguageCode(query.targetLang || 'ru'),
      body.name,
      body.words,
      body.updateExisting ?? false,
    ), {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ name: t.String({ minLength: 1, maxLength: 200 }), words: t.Array(t.String(), { minItems: 1, maxItems: 50000 }), updateExisting: t.Optional(t.Boolean()) }),
  })
  .get('/', async ({ userId, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return await dictionaryService.getUserDictionary(userId, targetLang)
  }, {
    cache: 'shortPrivate',
    query: t.Object({ targetLang: t.Optional(t.String()) }),
  })
  .get('/metadata', ({ userId, query }) =>
    dictionaryService.getWidgetMetadata(userId, normalizeLanguageCode(query.targetLang || 'ru')), {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
  })
  .post('/character-candidates', ({ userId, body, query }) =>
    dictionaryService.getCharacterCandidates(
      userId,
      normalizeLanguageCode(query.targetLang || 'ru'),
      normalizeLanguageCode(body.language),
      body.characters,
    ), {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ language: t.String({ maxLength: 32 }), characters: t.String({ maxLength: 8192 }) }),
  })
  .get('/page', async ({ userId, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return dictionaryService.getUserDictionaryPage(userId, targetLang, {
      ...query,
      offset: query.offset ?? 0,
      limit: query.limit ?? 50,
    })
  }, {
    cache: 'shortPrivate',
    query: t.Object({
      targetLang: t.Optional(t.String()),
      beforeId: t.Optional(t.Numeric({ minimum: 1, multipleOf: 1 })),
      beforeUpdatedAt: t.Optional(t.String({ maxLength: 64 })),
      offset: t.Optional(t.Numeric({ minimum: 0, maximum: 10000000, multipleOf: 1 })),
      limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100, multipleOf: 1 })),
      search: t.Optional(t.String({ maxLength: 500 })),
      language: t.Optional(t.String({ maxLength: 20 })),
      decks: t.Optional(t.String({ maxLength: 2000 })),
      difficulties: t.Optional(t.String({ maxLength: 500 })),
      statuses: t.Optional(t.String({ pattern: '^(all|[0-3])(,(all|[0-3]))*$' })),
    }),
  })
  .post('/', async ({ userId, body, query, request }) => {
    return withIdempotency({ userId, request, method: 'POST', path: '/api/dictionary' }, async (database) => {
      const targetLang = normalizeLanguageCode(query.targetLang || 'ru')
      const lang = body.language ? normalizeLanguageCode(body.language) : undefined
      await dictionaryService.upsertToUserDictionary(
        {
          ...body,
          language: lang,
        },
        userId,
        targetLang,
        database,
      )

      return { success: true }
    })
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: UpsertUserDictRequestSchema,
  })
  .post('/bulk/delete', async ({ userId, body }) => {
    await dictionaryService.bulkDeleteDict(userId, body.selection ?? body.wordIds)

    return { success: true }
  }, {
    body: BulkWordActionRequestSchema,
  })
  .post('/bulk/move', async ({ userId, body }) => {
    await dictionaryService.bulkMoveDict(userId, body.selection ?? body.wordIds, body.deckIds)

    return { success: true }
  }, {
    body: BulkWordActionRequestSchema,
  })
  .post('/generate-examples', async ({ userId, body, query, request }) => {
    return runText(request, userId, async (config) => {
      const targetLang = normalizeLanguageCode(query.targetLang || 'ru')
      const result = await generateWordExamples(
        userId,
        body.word,
        normalizeLanguageCode(body.language),
        targetLang,
        config,
      )

      return result
    })
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: GenerateExamplesRequestSchema,
  })
  .post('/auto-fill', async ({ userId, body, query, request }) => {
    return runText(request, userId, async (config) => {
      const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

      return await generateWordAutoFill(
        userId,
        body.word,
        normalizeLanguageCode(body.language || 'en'),
        targetLang,
        config,
      )
    })
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ word: t.String(), language: t.Optional(t.String()) }),
  })
  .post('/deep-dive', async ({ userId, body, query, request }) => {
    return runText(request, userId, async (config) => {
      const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

      return await generateDeepDiveQuiz(
        userId,
        body.word,
        normalizeLanguageCode(body.language),
        targetLang,
        body.mode,
        config,
      )
    })
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: DeepDiveRequestSchema,
  })
  .get('/prompts', async ({ userId }) => {
    return await dictionaryService.getCustomPrompts(userId)
  }, { cache: 'shortPrivate' })
  .post('/prompts', async ({ userId, body }) => {
    return await dictionaryService.createCustomPrompt(userId, body.name, body.prompt)
  }, {
    body: t.Object({ name: t.String(), prompt: t.String() }),
  })
  .patch('/prompts/:id', async ({ userId, params: { id }, body }) => {
    return await dictionaryService.updateCustomPrompt(Number(id), userId, body)
  }, {
    params: t.Object({ id: t.String() }),
    body: t.Object({ name: t.Optional(t.String()), prompt: t.Optional(t.String()) }),
  })
  .delete('/prompts/:id', async ({ userId, params: { id } }) => {
    await dictionaryService.deleteCustomPrompt(Number(id), userId)

    return { success: true }
  }, {
    params: t.Object({ id: t.String() }),
  })
  .post('/chat', async ({ userId, body, request }) => {
    return runText(request, userId, async (config) => {
      const result = await dictionaryService.dictionaryChat(
        userId,
        body.word,
        body.language,
        body.uiLanguage,
        body.customPromptId,
        body.userPromptText,
        config,
      )

      return { response: result }
    })
  }, {
    body: t.Object({
      word: t.String(),
      language: t.String(),
      customPromptId: t.Optional(t.Number()),
      userPromptText: t.Optional(t.String()),
      uiLanguage: t.String(),
    }),
  })
  .get('/decks', async ({ userId, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return await dictionaryService.getUserDecks(userId, targetLang)
  }, {
    cache: 'shortPrivate',
    query: t.Object({ targetLang: t.Optional(t.String()) }),
  })
  .post('/decks', async ({ userId, body, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return await dictionaryService.createDeck(
      userId,
      body.name,
      normalizeLanguageCode(body.language || 'en'),
      targetLang,
    )
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: CreateDeckRequestSchema,
  })
  .patch('/decks/:id', async ({ userId, params: { id }, body }) => {
    await dictionaryService.updateDeck(Number(id), userId, body.name)

    return { success: true }
  }, {
    params: t.Object({ id: t.String() }),
    body: CreateDeckRequestSchema,
  })
  .delete('/decks/:id', async ({ params: { id }, userId, query }) => {
    await dictionaryService.deleteDeck(Number(id), userId, (query.mode as 'keep' | 'delete_all' | 'delete_exclusive') || 'keep')

    return { success: true }
  }, {
    params: t.Object({ id: t.String() }),
    query: t.Object({ mode: t.Optional(t.Union([t.Literal('keep'), t.Literal('delete_all'), t.Literal('delete_exclusive')])) }),
  })
  .get('/catalog', async () => {
    return await dictionaryService.getCatalogDecks()
  }, { cache: 'longPublic' })
  .get('/catalog/:id/words', async ({ params: { id } }) => {
    return await dictionaryService.getCatalogWords(Number(id))
  }, {
    params: t.Object({ id: t.String() }),
    cache: 'longPublic',
  })
  .post('/catalog/:id/clone', async ({ userId, params: { id }, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')
    const deckId = await dictionaryService.cloneCatalogDeck(userId, Number(id), targetLang)

    return { success: true, deckId }
  }, {
    params: t.Object({ id: t.String() }),
    query: t.Object({ targetLang: t.Optional(t.String()) }),
  })
  .post('/import', async ({ userId, body, query, request }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return runText(request, userId, async (config) => {
      const counts = await observeImport('dictionary', { format: 'csv', total: body.rows.length }, () => dictionaryService.importCsv(
        userId,
        body,
        targetLang,
        config,
      ))

      return { success: true, ...counts }
    })
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: ImportCsvRequestSchema,
  })
  .get('/review/count', async ({ userId, query }) => {
    return dictionaryService.getReviewCount(
      userId,
      normalizeLanguageCode(query.language || query.lang || 'all'),
      query.targetLang || 'ru',
      reviewDeckId(query.deckId),
      query.difficulty,
    )
  }, {
    cache: 'shortPrivate',
    query: t.Object({
      targetLang: t.Optional(t.String()),
      language: t.Optional(t.String()),
      lang: t.Optional(t.String()),
      deckId: t.Optional(t.String()),
      difficulty: t.Optional(t.String()),
    }),
  })
  .get('/review', async ({ userId, query }) => {
    const normalizedLang = normalizeLanguageCode((query.language || query.lang) as string)
    const targetLang = (query.targetLang as string) || 'ru'

    const deckId = reviewDeckId(query.deckId)

    return await dictionaryService.getReviewQueue(
      userId,
      normalizedLang,
      targetLang,
      (query.mode as 'srs' | 'random' | 'deep_dive' | 'cram') || 'srs',
      deckId,
      query.difficulty as string | undefined,
    )
  }, {
    cache: 'shortPrivate',
    query: t.Object({
      targetLang: t.Optional(t.String()),
      language: t.Optional(t.String()),
      lang: t.Optional(t.String()),
      mode: t.Optional(t.String()),
      deckId: t.Optional(t.String()),
      difficulty: t.Optional(t.String()),
    }),
  })
  .post('/review', async ({ userId, body, request }) => {
    return withIdempotency({ userId, request, method: 'POST', path: '/api/dictionary/review' }, async (database) => {
      await dictionaryService.processSrsReview(
        body.wordId,
        userId,
        body.grade,
        database,
        body.reviewedAt,
      )

      return { success: true }
    })
  }, {
    body: SrsReviewRequestSchema,
  })
  .post('/pronunciation', async ({ userId, body, query, request }) => {
    const config = extractLlmConfig(request)
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    if (!body.audio || !body.word)
      throw new AppError(400, ERROR_CODES.DICTIONARY.AUDIO_AND_WORD_REQUIRED, 'Audio and word required')

    return await checkPronunciationAudio(
      userId,
      body.word,
      normalizeLanguageCode(body.language),
      targetLang,
      body.audio as File,
      config,
    )
  }, {
    query: t.Object({ targetLang: t.Optional(t.String()) }),
    body: t.Object({ audio: t.Any(), word: t.String(), language: t.String() }),
  })
  .get('/:word', async ({ userId, params: { word }, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')

    return await dictionaryService.getWordFromUserDictionary(
      safeDecodeUriComponent(word),
      userId,
      targetLang,
      query.language ? normalizeLanguageCode(query.language) : undefined,
    )
  }, {
    cache: 'shortPrivate',
    params: t.Object({ word: t.String() }),
    query: t.Object({ targetLang: t.Optional(t.String()), language: t.Optional(t.String({ minLength: 1 })) }),
  })
  .delete('/:word', async ({ userId, params: { word }, query }) => {
    const targetLang = normalizeLanguageCode(query.targetLang || 'ru')
    await dictionaryService.removeFromUserDictionary(
      safeDecodeUriComponent(word),
      userId,
      targetLang,
      query.language ? normalizeLanguageCode(query.language) : undefined,
    )

    return { success: true }
  }, {
    params: t.Object({ word: t.String() }),
    query: t.Object({ targetLang: t.Optional(t.String()), language: t.Optional(t.String({ minLength: 1 })) }),
  })
