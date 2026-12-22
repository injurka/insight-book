import type { BatchAnalysisRequest } from '../types'
import path from 'node:path'
import {
  AnalyzeBatchRequestSchema,
  AnalyzeSentenceRequestSchema,
  CheckCacheRequestSchema,
  CreateCustomBookSchema,
  UpdateBookSchema,
  UpdateStatsSchema,
} from '@injurka/insight-book-contracts'
import { TTS_TEXT_MAX_LENGTH } from '@injurka/insight-book-language-utils'
import { Elysia, t } from 'elysia'
import { extractLlmConfig, normalizeLanguageCode } from '~/utils/helpers'
import { CORS_HEADERS } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { bookRepository } from '../repositories/book.repository'
import { bookAnalysisService } from '../services/book-analysis.service'
import { suggestBookMetadata } from '../services/book-metadata'
import { getBookAssetFolder, verifyBookAssetSignature } from '../services/book-parsers/book-asset.utils'
import { bookUploadService } from '../services/book-upload.service'
import { bookService } from '../services/book.service'
import { appendImport, beginImport, importStatus } from '../services/manga-import.service'
import { storageService } from '../services/storage.service'
import { getCachedTts, transcribeAudio } from '../services/tts.service'
import { optionalAuthPlugin } from '../utils/auth'
import { CACHE_PROFILES, cachePlugin } from '../utils/cache'
import { runText } from '../utils/device-text'
import { AppError, handleElysiaError } from '../utils/errors'
import { isSafePublicImageFilename, PUBLIC_MEDIA_SECURITY_HEADERS } from '../utils/image-upload'
import { createRateLimiter, getClientIp } from '../utils/rate-limit'

const bookUploadLimiter = createRateLimiter(60, 60_000)
const metadataLimiter = createRateLimiter(10, 60_000)
const ttsLimiter = createRateLimiter(60, 60_000)

export const bookController = new Elysia({ prefix: '/api/books' })
  .use(optionalAuthPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .get('/', async (ctx) => {
    const { userId, query, set } = ctx
    const targetLang = (query.targetLang as string) || 'ru'

    if (!userId)
      throw new AppError(401, ERROR_CODES.AUTH.UNAUTHORIZED, 'Unauthorized')

    set.headers['Cache-Control'] = CACHE_PROFILES.shortPrivate

    return bookService.getUserBooks(userId as number, targetLang)
  })
  .get('/public', async (ctx) => {
    const { userId, query, set } = ctx
    const page = Math.max(1, Number.parseInt((query.page as string) || '1'))
    const limit = Math.max(1, Number.parseInt((query.limit as string) || '20'))
    const tag = query.tag as string | undefined
    const search = query.search as string | undefined
    const language = query.lang as string | undefined
    const targetLang = (query.targetLang as string) || 'ru'

    set.headers['Cache-Control'] = 'no-store'

    return bookService.getPublicBooks(
      page,
      limit,
      tag || null,
      search || null,
      language || null,
      targetLang,
      (userId as number) || null,
    )
  })
  .post('/:id/suggest-metadata', ({ params: { id }, userId, request }) => {
    metadataLimiter(`book-metadata:${userId}`)

    return runText(request, userId!, config => suggestBookMetadata(Number(id), userId!, config))
  }, { requireAuth: true, params: t.Object({ id: t.Numeric({ minimum: 1 }) }) })
  .get('/:id/info', async ({ params: { id }, userId, query }) => {
    const targetLang = (query.targetLang as string) || 'ru'
    const info = await bookService.getBookInfo(Number(id), userId, targetLang)

    return info
  }, { cache: 'shortPrivate' })
  .get('/:id/sentence-coverage', ({ params: { id }, userId, query }) =>
    bookAnalysisService.getSentenceCoverage(Number(id), userId, query.targetLang ?? 'ru'), {
    query: t.Object({ targetLang: t.Optional(t.String({ maxLength: 35 })) }),
    cache: 'shortPrivate',
  })
  .get('/:id/cache-all', async ({ params: { id }, userId, query }) => {
    const targetLang = (query.targetLang as string) || 'ru'

    return bookAnalysisService.getAllCache(Number(id), userId!, targetLang)
  }, { requireAuth: true, cache: 'shortPrivate' })
  .post('/:id/start', async ({ params: { id }, userId }) => {
    return bookService.startReading(Number(id), userId!)
  }, { requireAuth: true })
  .post('/:id/analyze-vocabulary', async ({ params: { id }, userId }) => {
    return bookAnalysisService.analyzeVocabulary(Number(id), userId!)
  }, { requireAuth: true })
  .patch('/:id', async ({ params: { id }, userId, body }) => {
    return bookService.updateBook(Number(id), userId!, body)
  }, {
    requireAuth: true,
    body: UpdateBookSchema,
  })
  .post('/:id/analyze-book', async ({ params: { id }, userId, request }) => {
    return runText(request, userId!, async (config) => {
      return bookAnalysisService.analyzeBookStats(Number(id), userId!, config)
    })
  }, { requireAuth: true })
  .patch('/:id/cover', async ({ params: { id }, userId, body }) => {
    const file = body.file as File

    return bookService.updateCover(Number(id), userId!, file)
  }, {
    requireAuth: true,
    body: t.Object({ file: t.File() }),
  })
  .patch('/:id/stats', async ({ params: { id }, userId, body }) => {
    return bookService.updateStats(Number(id), userId!, body)
  }, {
    requireAuth: true,
    body: UpdateStatsSchema,
  })
  .post('/', async ({ userId, body, request }) => {
    bookUploadLimiter(`book-upload:${userId}:${getClientIp(request)}`)
    const file = body.file as File

    return bookUploadService.uploadBook(userId!, file)
  }, {
    requireAuth: true,
    body: t.Object({ file: t.File() }),
  })
  .post('/upload/start', ({ userId, body, request }) => {
    bookUploadLimiter(`book-upload:${userId}:${getClientIp(request)}`)

    return beginImport(userId!, body.filename, body.size)
  }, { requireAuth: true, body: t.Object({ filename: t.String({ maxLength: 512 }), size: t.Integer() }) })
  .post('/upload/:jobId/chunk', ({ userId, params, body, query }) =>
    appendImport(
      userId!,
      params.jobId,
      Number(query.offset),
      body.file,
    ), {
    requireAuth: true,
    body: t.Object({ file: t.File({ maxSize: 4194304 }) }),
  })
  .get('/upload/:jobId', ({ userId, params, set }) => {
    set.headers['cache-control'] = 'no-store'

    return importStatus(userId!, params.jobId)
  }, { requireAuth: true })
  .post('/upload', async ({ userId, body, request, query }) => {
    bookUploadLimiter(`book-upload:${userId}:${getClientIp(request)}`)
    const file = body.file as File

    return bookUploadService.uploadBook(userId!, file, query.background === '1')
  }, {
    requireAuth: true,
    body: t.Object({ file: t.File() }),
  })
  .post('/custom', async ({ userId, body, request }) => {
    return bookUploadService.createCustomBook(userId!, body, request)
  }, {
    requireAuth: true,
    body: CreateCustomBookSchema,
  })
  .post('/:id/manga-chapter', async ({ params: { id }, userId, body, request }) => {
    const chapterTitle = body.chapterTitle || ''
    let files = body.files

    if (!Array.isArray(files))
      files = [files]

    return bookUploadService.appendMangaChapter(
      Number(id),
      userId!,
      chapterTitle,
      files.filter(Boolean) as File[],
      request,
    )
  }, {
    requireAuth: true,
    body: t.Object({
      chapterTitle: t.Optional(t.String()),
      files: t.Union([t.File(), t.Array(t.File())]),
    }),
  })
  .delete('/:id', async ({ params: { id }, userId }) => {
    return bookService.deleteBook(Number(id), userId!)
  }, { requireAuth: true })
  .get('/:id/toc', async ({ params: { id }, userId }) => {
    const toc = await bookService.getToc(Number(id), userId!)

    return toc
  }, { requireAuth: true, cache: 'shortPrivate' })
  .get('/:id/page/:pageNum', async ({ params: { id, pageNum }, userId, query, request }) => {
    const isSync = query.sync === 'true'
    const config = extractLlmConfig(request)
    const page = await bookService.getPage(
      Number(id),
      Number(pageNum),
      userId!,
      isSync,
      config,
    )

    return page
  }, { requireAuth: true, cache: 'shortPrivate' })
  .post('/:id/page/:pageNum/read', ({ params, userId }) =>
    bookService.confirmMangaRead(Number(params.id), Number(params.pageNum), userId!), { requireAuth: true })
  .post('/:id/page/:pageNum/ocr-device', ({ params, userId, request }) =>
    runText(request, userId!, async (config) => {
      if (!config.deviceGenerate)
        throw new AppError(400, 'DEVICE_REQUIRED', 'Device OCR requires a connected model')

      return bookService.getMangaOcr(
        Number(params.id),
        Number(params.pageNum),
        userId!,
        config,
      )
    }), { requireAuth: true })
  .post('/:id/page/:pageNum/ocr', ({ params, userId, request, query }) =>
    bookService.getMangaOcr(
      Number(params.id),
      Number(params.pageNum),
      userId!,
      extractLlmConfig(request),
      query.refresh === 'true',
    ), {
    requireAuth: true,
    cache: 'shortPrivate',
  })
  .get('/:id/page/:pageNum/dict', async ({ params: { id, pageNum }, userId, query }) => {
    const targetLang = (query.targetLang as string) || 'ru'
    const dict = await bookService.getPageDictionary(
      Number(id),
      Number(pageNum),
      userId!,
      targetLang,
    )

    return { pageDictionary: dict }
  }, { requireAuth: true, cache: 'shortPrivate' })
  .get('/:id/page/:pageNum/image', async ({ params: { id, pageNum }, userId, set }) => {
    const book = await bookRepository.findFirstBook(Number(id))

    if (!book) {
      set.status = 404

      return 'Not found'
    }

    if (book.userId !== userId && !book.isPublic) {
      set.status = 403

      return 'Forbidden'
    }

    const pageRow = await bookRepository.getMangaPageMetadata(Number(id), Number(pageNum))

    if (!pageRow || !pageRow.imageUrl) {
      set.status = 404

      return 'Not found'
    }

    const cleanKey = pageRow.imageUrl.replace(/^\/?(api\/)?uploads\//i, '').replace(/^\//, '')
    const fileData = await storageService.getFile(cleanKey)

    if (!fileData) {
      set.status = 404

      return 'Not found'
    }

    const buffer = Buffer.from(fileData.buffer)
    const ext = path.extname(cleanKey).slice(1).toLowerCase()

    set.headers = {
      ...CORS_HEADERS,
      ...PUBLIC_MEDIA_SECURITY_HEADERS,
      'Content-Type': fileData.contentType.startsWith('image/') ? fileData.contentType : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
    }

    return buffer
  }, { cache: 'shortPrivate' })
  .get('/:id/assets/:filename', async ({ params: { id, filename }, query, userId, set }) => {
    const bookId = Number(id)

    if (!Number.isInteger(bookId) || bookId <= 0 || !isSafePublicImageFilename(filename)) {
      set.status = 404

      return 'Not found'
    }

    const book = await bookRepository.findFirstBook(bookId)

    if (!book) {
      set.status = 404

      return 'Not found'
    }

    const hasValidSignature = verifyBookAssetSignature(
      bookId,
      filename,
      query.exp as string | undefined,
      query.sig as string | undefined,
    )
    const hasSessionAccess = book.isPublic || (userId !== null && book.userId === userId)

    if (!hasValidSignature && !hasSessionAccess) {
      set.status = 403

      return 'Forbidden'
    }

    const folderName = getBookAssetFolder(book)
    const fileData = await storageService.getFile(`books/${folderName}/images/${filename}`)

    if (!fileData || !fileData.contentType.startsWith('image/')) {
      set.status = 404

      return 'Not found'
    }

    set.headers = {
      ...CORS_HEADERS,
      ...PUBLIC_MEDIA_SECURITY_HEADERS,
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Type': fileData.contentType,
      'Cache-Control': 'private, max-age=3600',
    }

    return Buffer.from(fileData.buffer)
  })
  .get('/:id/word/:word', async ({ params: { id, word }, userId, query }) => {
    const targetLang = (query.targetLang as string) || 'ru'

    return bookService.lookupWord(
      Number(id),
      word,
      userId!,
      targetLang,
    )
  }, { requireAuth: true })
  .post('/:id/cache-check', async ({ params: { id }, userId, body, query }) => {
    const targetLang = (query.targetLang as string) || body.targetLanguage || 'ru'
    const results = await bookAnalysisService.checkCache(
      Number(id),
      userId!,
      body.items,
      body.language,
      targetLang,
    )

    return { results }
  }, {
    requireAuth: true,
    body: CheckCacheRequestSchema,
  })
  .post('/:id/analyze', async ({
    params: { id },
    userId,
    body,
    query,
    request,
  }) => {
    const targetLang = (body.refresh && body.targetLanguage) || (query.targetLang as string) || body.targetLanguage || 'ru'

    return runText(request, userId!, async (config) => {
      return bookAnalysisService.analyzeSentence(
        Number(id),
        userId!,
        body.sentence,
        body.language,
        body.context || '',
        targetLang,
        body.type,
        config,
        body.refresh,
      )
    })
  }, {
    requireAuth: true,
    body: AnalyzeSentenceRequestSchema,
  })
  .post('/:id/tts', async ({ params: { id }, userId, body, request }) => {
    ttsLimiter(`tts:${userId}:${getClientIp(request)}`)
    const { text, voice, forceCacheBypass } = body as { text: string, voice: string, forceCacheBypass?: boolean }
    const config = extractLlmConfig(request)
    const result = await bookService.generateTts(
      Number(id),
      userId!,
      text as string,
      voice,
      forceCacheBypass || false,
      config,
    )

    return result
  }, {
    requireAuth: true,
    body: t.Object({
      text: t.String({ minLength: 1, maxLength: TTS_TEXT_MAX_LENGTH }),
      voice: t.String({ maxLength: 100 }),
      forceCacheBypass: t.Optional(t.Boolean()),
    }),
  })
  .post('/:id/analyze-batch', async ({
    params: { id },
    userId,
    body,
    query,
    request,
  }) => {
    const targetLang = (query.targetLang as string) || body.targetLanguage || 'ru'

    return runText(request, userId!, async (config) => {
      const results = await bookAnalysisService.analyzeBatch(
        Number(id),
        userId!,
        body.items as BatchAnalysisRequest[],
        body.language,
        targetLang,
        config,
      )

      return { results }
    })
  }, {
    requireAuth: true,
    body: AnalyzeBatchRequestSchema,
  })

export const ttsController = new Elysia()
  .use(optionalAuthPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .post('/api/tts/cache-check', async ({ body }) => {
    const audio = await getCachedTts(body.text, body.voice)

    return { audioBase64: audio?.audioBase64 ?? null }
  }, {
    requireAuth: true,
    cache: 'shortPrivate',
    body: t.Object({
      text: t.String({ minLength: 1, maxLength: TTS_TEXT_MAX_LENGTH }),
      voice: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
    }),
  })
  .post('/api/tts', async ({ userId, body, request }) => {
    ttsLimiter(`tts:${userId}:${getClientIp(request)}`)
    const { text, voice, forceCacheBypass } = body as { text: string, voice: string, forceCacheBypass?: boolean }
    const config = extractLlmConfig(request)
    const result = await bookService.standaloneTts(
      userId!,
      text as string,
      voice,
      forceCacheBypass || false,
      config,
    )

    return result
  }, {
    requireAuth: true,
    body: t.Object({
      text: t.String({ minLength: 1, maxLength: TTS_TEXT_MAX_LENGTH }),
      voice: t.String({ maxLength: 100 }),
      forceCacheBypass: t.Optional(t.Boolean()),
    }),
  })
  .post('/api/tts/transcribe', async ({ userId, body, request }) => {
    ttsLimiter(`stt:${userId}:${getClientIp(request)}`)
    const config = extractLlmConfig(request)

    if (!body.audio)
      throw new AppError(400, ERROR_CODES.DICTIONARY.AUDIO_AND_WORD_REQUIRED, 'Audio required')

    return await transcribeAudio(
      userId!,
      body.audio as File,
      body.language ? normalizeLanguageCode(body.language) : undefined,
      config,
    )
  }, {
    requireAuth: true,
    body: t.Object({
      audio: t.Any(),
      language: t.Optional(t.String()),
    }),
  })

export const uploadsController = new Elysia()
  .use(cachePlugin)
  .get('/api/uploads/covers/:filename', async ({ params: { filename }, set }) => {
    if (!isSafePublicImageFilename(filename)) {
      set.status = 404

      return 'Not found'
    }

    const fileData = await storageService.getFile(`covers/${filename}`)

    if (!fileData || !fileData.contentType.startsWith('image/')) {
      set.status = 404

      return 'Not found'
    }

    set.headers = {
      ...CORS_HEADERS,
      ...PUBLIC_MEDIA_SECURITY_HEADERS,
      'Content-Type': fileData.contentType,
    }

    return Buffer.from(fileData.buffer)
  }, { cache: 'immutable' })
