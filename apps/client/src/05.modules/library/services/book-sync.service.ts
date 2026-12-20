import type { SyncNotificationPhase, SyncProgressNotificationOptions } from '../model'
import type { LlmAnalysis, PagePayload } from '~/01.shared/types/models'
import { isValidWordForLanguage } from '@injurka/insight-book-language-utils'
import { v4 as uuidv4 } from 'uuid'
import { ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { useTracking } from '~/01.shared/composables/use-tracking'
import { buildBookTtsCacheKey, DEFAULT_TTS_VOICE } from '~/01.shared/constants/tts'
import { decodeMangaImage } from '~/01.shared/lib/manga-image'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { registerBookCoverUrl } from './book-cover.service'
import { startBookSyncNotification } from './book-sync-notification.service'
import { extractPageData } from './book-sync-parser'

function getRepos() {
  return useRepos()
}

export const syncState = ref<'idle' | 'running' | 'finished' | 'error'>('idle')
export const syncErrorCode = ref<string | null>(null)

export function isTokenLimitError(e: unknown): boolean {
  if (!e || typeof e !== 'object')
    return false

  const err = e as { code?: string, status?: number, message?: string }

  return (
    err.code === 'TOKEN_LIMIT_EXCEEDED'
    || err.status === 403
    || (typeof err.message === 'string' && (
      err.message.includes('TOKEN_LIMIT_EXCEEDED')
      || err.message.toLowerCase().includes('token limit')
      || err.message.toLowerCase().includes('лимит')
    ))
  )
}

export const syncProgress = ref({
  bookId: 0,
  selectedPages: undefined as number[] | undefined,
  analysisFailed: [] as number[],
  audioFailed: [] as number[],
  missing: [] as number[],
  unrecognized: [] as number[],
  pagesTotal: 0,
  pagesDone: 0,
  sentencesTotal: 0,
  sentencesDone: 0,
  sentencesFromCache: 0,
  wordsTotal: 0,
  wordsDone: 0,
  wordsFromCache: 0,
  ttsTotal: 0,
  ttsDone: 0,
  ttsFromCache: 0,
  totalPreloadedCache: 0,
  currentTask: '',
})

export const syncOptions = ref({
  cachePages: true,
  cacheOcr: false,
  analyzeSentences: false,
  analyzeWords: false,
  ttsSentences: false,
  ttsWords: false,
})

export interface SyncBook {
  type?: string
  id: number
  language: string
  totalPages: number
  coverUrl: string | null
  localCoverUrl?: string | null
}

export interface BookSyncOptions {
  selectedPages?: number[]
  cacheOcr?: boolean
  retryPages?: number[]
  cachePages: boolean
  analyzeSentences: boolean
  analyzeWords?: boolean
  ttsSentences?: boolean
  ttsWords?: boolean
}

interface AnalysisContext {
  progress: typeof syncProgress.value
  activity: typeof syncActivity.value
  retryPages?: number[]
  bookId: number
  language: string
  totalPages: number
  signal: AbortSignal
  batchSize: number
  concurrencyLimit: number
}

let syncAbortController: AbortController | null = null
const syncActivity = ref<{ phase: SyncNotificationPhase, currentPage: number }>({ phase: 'preparing', currentPage: 0 })
let stopNotification: (() => Promise<void>) | undefined

function startSyncProgressNotification(notificationOptions: SyncProgressNotificationOptions | undefined): void {
  if (!notificationOptions)
    return

  stopNotification = startBookSyncNotification(notificationOptions, () => ({
    ...syncProgress.value,
    ...syncActivity.value,
  }))
}

async function stopSyncProgressNotification(): Promise<void> {
  const stop = stopNotification
  stopNotification = undefined
  await stop?.()
}

export function cancelSync(): void {
  if (syncAbortController) {
    syncAbortController.abort()
    syncAbortController = null
  }

  void stopSyncProgressNotification()

  syncState.value = 'idle'
}

async function fetchAndHydrateServerCache(ctx: AnalysisContext): Promise<void> {
  ctx.activity.phase = 'serverCache'

  try {
    ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.downloadingServerCache')
    const settingsStore = useGlobalSettingsStore()
    const targetLang = settingsStore.appLanguage
    const res = await getRepos().analysis.getAllCacheAll(ctx.bookId, targetLang)

    ctx.signal.throwIfAborted()

    if (res && res.results && res.results.length > 0) {
      ctx.progress.totalPreloadedCache = res.results.length
      const CHUNK_SIZE = 50

      for (let i = 0; i < res.results.length; i += CHUNK_SIZE) {
        if (ctx.signal.aborted)
          throw new Error('Aborted')

        const chunk = res.results.slice(i, i + CHUNK_SIZE)
        await Promise.all(chunk.map(item => getRepos().analysis.saveLocalAnalysis(item.sentence, item.analysis, ctx.language)))

        ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.savingCache', {
          done: Math.min(i + CHUNK_SIZE, res.results.length),
          total: res.results.length,
        })
      }
    }
  }
  catch (e) {
    const err = e as Error

    if (err.name === 'AbortError' || err.message === 'Aborted' || isTokenLimitError(e))
      throw err

    console.warn('[Sync Service] Failed to pre-fetch server cache in bulk:', e)
  }
}

/** Синхронизирует оглавление книги (ошибки не прерывают синк). */
async function syncBookToc(bookId: number, signal: AbortSignal): Promise<void> {
  try {
    const repos = getRepos()
    const toc = await repos.book.getToc(bookId, signal)
    signal.throwIfAborted()
    await repos.book.saveLocalToc(bookId, toc)
  }
  catch { }
}

/** Кэширует обложку книги локально, если её ещё нет. */
async function cacheBookCover(book: SyncBook, cachePages: boolean, ctx: AnalysisContext): Promise<void> {
  const { signal } = ctx

  if (!cachePages || !book.coverUrl || book.localCoverUrl || signal.aborted)
    return

  const repos = getRepos()
  ctx.activity.phase = 'cover'
  ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.cachingCover')
  const cachedCover = await repos.book.getLocalCover(book.id)

  if (cachedCover || signal.aborted)
    return

  try {
    const blob = await repos.book.fetchImageBlob(book.coverUrl, { signal })

    if (signal.aborted)
      return

    await repos.book.saveLocalCover(book.id, blob)
    book.localCoverUrl = registerBookCoverUrl(book.id, blob)
  }
  catch (e) {
    if (signal.aborted)
      throw e

    console.warn('Failed to cache cover', e)
  }
}

function canCacheMangaPageImage(page: PagePayload | undefined, cachePages: boolean, signal: AbortSignal): page is PagePayload & { type: 'manga', imageUrl: string } {
  return cachePages && !signal.aborted && page?.type === 'manga' && Boolean(page.imageUrl)
}

async function cachePageAssets(
  bookId: number,
  page: PagePayload | undefined,
  pageNum: number,
  cachePages: boolean,
  signal: AbortSignal,
): Promise<void> {
  if (!canCacheMangaPageImage(page, cachePages, signal))
    return

  const repos = getRepos()
  const cachedImage = await repos.book.getLocalImage(bookId, pageNum)

  if (cachedImage) {
    try {
      URL.revokeObjectURL(await decodeMangaImage(cachedImage, signal))

      return
    }
    catch {
      signal.throwIfAborted()
      await repos.book.discardImage(bookId, pageNum).catch(() => {})
    }
  }

  const blob = await repos.book.fetchImageBlob(page.imageUrl, { signal })
  URL.revokeObjectURL(await decodeMangaImage(blob, signal))
  await repos.book.saveLocalImage(bookId, pageNum, blob)
}

/**
 * Общий шаг анализа текстов (предложений или слов):
 * локальный кэш → серверный кэш → пакетный LLM-анализ.
 */
async function filterServerCachedTexts(
  missingTexts: string[],
  type: 'sentence' | 'word',
  ctx: AnalysisContext,
  doneKey: 'sentencesDone' | 'wordsDone',
  cacheKey: 'sentencesFromCache' | 'wordsFromCache',
) {
  if (missingTexts.length === 0)
    return

  try {
    const repos = getRepos()
    const checkItems = missingTexts.map(textItem => ({ text: textItem, type }))
    const res = await repos.analysis.checkCache(
      ctx.bookId,
      checkItems,
      ctx.language,
      ctx.signal,
    )
    const cacheMap = new Map(res.results.map(resItem => [resItem.sentence, resItem.analysis]))

    for (let j = missingTexts.length - 1; j >= 0; j--) {
      const text = missingTexts[j]
      const serverCached = cacheMap.get(text) as LlmAnalysis

      if (serverCached) {
        ctx.signal.throwIfAborted()
        const saved = await repos.analysis.saveLocalAnalysis(text, serverCached, ctx.language)
        missingTexts.splice(j, 1)

        if (saved !== false) {
          ctx.progress[doneKey]++
          ctx.progress[cacheKey]++
        }
      }
    }
  }
  catch (e) {
    const err = e as Error

    if (err.name === 'AbortError' || isTokenLimitError(e))
      throw err
  }
}

async function analyzeMissingTexts(
  texts: string[],
  type: 'sentence' | 'word',
  ctx: AnalysisContext,
  totalKey: 'sentencesTotal' | 'wordsTotal',
  doneKey: 'sentencesDone' | 'wordsDone',
  cacheKey: 'sentencesFromCache' | 'wordsFromCache',
  pageNum: number,
): Promise<void> {
  const repos = getRepos()
  ctx.activity.phase = type === 'sentence' ? 'sentences' : 'words'
  ctx.progress[totalKey] += texts.length
  const missingTexts: string[] = []

  for (const text of texts) {
    const cached = await repos.analysis.getLocalAnalysis(text, ctx.language)

    if (cached) {
      ctx.progress[doneKey]++
      ctx.progress[cacheKey]++
    }
    else {
      missingTexts.push(text)
    }
  }

  await filterServerCachedTexts(
    missingTexts,
    type,
    ctx,
    doneKey,
    cacheKey,
  )

  const batches: string[][] = []

  for (let j = 0; j < missingTexts.length; j += ctx.batchSize)
    batches.push(missingTexts.slice(j, j + ctx.batchSize))

  for (let j = 0; j < batches.length; j += ctx.concurrencyLimit) {
    if (ctx.signal.aborted)
      throw new Error('Aborted')

    const currentBatches = batches.slice(j, j + ctx.concurrencyLimit)

    await Promise.all(currentBatches.map(async (batch) => {
      const itemsToAnalyze = batch.map(t => ({ id: uuidv4(), sentence: t, type }))

      try {
        const res = await repos.analysis.analyzeBatch(
          ctx.bookId,
          itemsToAnalyze,
          ctx.language,
          ctx.signal,
        )

        const byId = new Map(res.results.map(result => [result.id, result.analysis]))

        for (const item of itemsToAnalyze) {
          ctx.signal.throwIfAborted()
          const analysis = byId.get(item.id)

          if (analysis && await repos.analysis.saveLocalAnalysis(item.sentence, analysis, ctx.language) !== false)
            ctx.progress[doneKey]++
        }
      }
      catch (e) {
        const err = e as Error

        if (err.name === 'AbortError' || isTokenLimitError(e))
          throw err

        console.error(`Analyze ${type} error:`, err)
      }
    }))
    const taskKey = type === 'sentence'
      ? 'bookInfo.syncTask.analyzingSentences'
      : 'bookInfo.syncTask.analyzingWords'
    ctx.progress.currentTask = i18n.global.t(taskKey, {
      page: pageNum,
      total: ctx.totalPages,
    })
  }
}

/** Генерирует TTS-аудио для предложений и слов страницы. */
async function generateTtsForTexts(texts: string[], ctx: AnalysisContext, pageNum: number): Promise<void> {
  const repos = getRepos()
  ctx.activity.phase = 'audio'
  ctx.progress.ttsTotal += texts.length
  const ttsConcurrency = 3
  const settingsStore = useGlobalSettingsStore()
  const voice = settingsStore.ttsVoice || DEFAULT_TTS_VOICE

  for (let j = 0; j < texts.length; j += ttsConcurrency) {
    if (ctx.signal.aborted)
      throw new Error('Aborted')

    const batch = texts.slice(j, j + ttsConcurrency)

    await Promise.all(batch.map(async (text) => {
      if (ctx.signal.aborted)
        return

      const normalizedText = text.trim().toLowerCase()
      const cacheKey = buildBookTtsCacheKey(ctx.bookId, voice, normalizedText)

      try {
        const cached = await repos.analysis.getLocalTts(cacheKey)

        if (!cached) {
          const res = await repos.analysis.generateTts(
            ctx.bookId,
            text,
            voice,
            ctx.signal,
          )
          ctx.signal.throwIfAborted()

          if (!res.audioBase64 || await repos.analysis.saveLocalTts(cacheKey, res.audioBase64, res.cache) === false)
            return
        }
        else {
          ctx.progress.ttsFromCache++
        }

        ctx.progress.ttsDone++
      }
      catch (e: unknown) {
        const err = e as Error

        if (err.name === 'AbortError' || isTokenLimitError(e))
          throw err

        console.error('TTS Sync error:', e)
      }
    }))
    ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.generatingAudio', {
      page: pageNum,
      total: ctx.totalPages,
    })
  }
}

/** Выполняет анализ предложений и слов на странице. */
async function processPageAnalysis(
  sentences: string[],
  words: string[],
  options: typeof syncOptions.value,
  ctx: AnalysisContext,
  pageNum: number,
): Promise<void> {
  if (options.analyzeSentences) {
    await analyzeMissingTexts(
      sentences,
      'sentence',
      ctx,
      'sentencesTotal',
      'sentencesDone',
      'sentencesFromCache',
      pageNum,
    )
  }

  if (options.analyzeWords) {
    await analyzeMissingTexts(
      words,
      'word',
      ctx,
      'wordsTotal',
      'wordsDone',
      'wordsFromCache',
      pageNum,
    )
  }
}

/** Генерирует TTS-аудио для предложений и слов страницы, если включено. */
async function processPageTts(
  sentences: string[],
  words: string[],
  options: typeof syncOptions.value,
  ctx: AnalysisContext,
  pageNum: number,
): Promise<void> {
  if (!options.ttsSentences && !options.ttsWords)
    return

  const ttsItems = [...(options.ttsSentences ? sentences : []), ...(options.ttsWords ? words : [])]
  await generateTtsForTexts(ttsItems, ctx, pageNum)
}

/** Обрабатывает одну страницу: кэширование, парсинг, анализ и TTS. */
async function downloadPage(ctx: AnalysisContext, pageNum: number, cachePages: boolean) {
  try {
    const page = await getRepos().book.getPage(
      ctx.bookId,
      pageNum,
      true,
      { signal: ctx.signal },
    )

    if (!page)
      throw new Error('Missing page metadata')

    await cachePageAssets(
      ctx.bookId,
      page,
      pageNum,
      cachePages,
      ctx.signal,
    )

    return page
  }
  catch (error) {
    ctx.signal.throwIfAborted()
    console.warn(`Failed to cache page ${pageNum}`, error)
    ctx.progress.missing.push(pageNum)

    return null
  }
}

async function recognizePage(page: PagePayload, ctx: AnalysisContext) {
  try {
    const repo = getRepos().book
    const result = page.ocrVersion && page.ocrBlocks ? page : await repo.getMangaOcr(page, ctx.signal)

    if (result.ocrBlocks?.length)
      await repo.getPageDict(ctx.bookId, page.pageNum, ctx.signal).catch(() => {})

    return result
  }
  catch (error) {
    ctx.signal.throwIfAborted()

    if (isTokenLimitError(error))
      throw error

    ctx.progress.unrecognized.push(page.pageNum)

    return null
  }
}

async function processPage(
  book: SyncBook,
  pageNum: number,
  options: typeof syncOptions.value,
  ctx: AnalysisContext,
): Promise<void> {
  if (ctx.signal.aborted)
    throw new Error('Aborted')

  Object.assign(ctx.activity, { phase: 'pages', currentPage: pageNum })
  ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.loadingContent', {
    page: pageNum,
    total: book.totalPages,
  })

  let page = await downloadPage(ctx, pageNum, options.cachePages)

  if (!page)
    return

  if (page.type === 'manga' && needsOcr(options)) {
    page = await recognizePage(page, ctx)

    if (!page)
      return
  }

  await processPageLearning(
    book,
    pageNum,
    page,
    options,
    ctx,
  )
  ctx.progress.pagesDone++
}

async function processPageLearning(
  book: SyncBook,
  pageNum: number,
  page: NonNullable<Awaited<ReturnType<typeof downloadPage>>>,
  options: typeof syncOptions.value,
  ctx: AnalysisContext,
) {
  const { sentences, words: rawWords } = extractPageData(page, {
    extractSentences: options.analyzeSentences || options.ttsSentences,
    extractWords: options.analyzeWords || options.ttsWords,
  })
  // Слова не из языка книги не анализируем и не озвучиваем (сервер их всё равно отклонит) —
  // фильтруем до подсчёта прогресса, чтобы счётчики не «застревали»
  const words = rawWords.filter(w => isValidWordForLanguage(w, book.language))

  const progress = ctx.progress
  const previousAnalysis = progress.sentencesDone + progress.wordsDone
  const previousAudio = progress.ttsDone

  await processPageAnalysis(
    sentences,
    words,
    options,
    ctx,
    pageNum,
  )

  await processPageTts(
    sentences,
    words,
    options,
    ctx,
    pageNum,
  )
  const expectedAnalysis = (options.analyzeSentences ? sentences.length : 0) + (options.analyzeWords ? words.length : 0)
  const expectedAudio = (options.ttsSentences ? sentences.length : 0) + (options.ttsWords ? words.length : 0)

  if (progress.sentencesDone + progress.wordsDone - previousAnalysis < expectedAnalysis)
    progress.analysisFailed.push(pageNum)

  if (progress.ttsDone - previousAudio < expectedAudio)
    progress.audioFailed.push(pageNum)
}

function needsOcr(options: typeof syncOptions.value) {
  return options.cacheOcr || options.analyzeSentences || options.analyzeWords || options.ttsSentences || options.ttsWords
}

async function processBookPages(book: SyncBook, options: typeof syncOptions.value, ctx: AnalysisContext): Promise<void> {
  const pages = ctx.retryPages ?? ctx.progress.selectedPages ?? Array.from({ length: book.totalPages }, (_, i) => i + 1)

  for (const pageNum of pages) {
    await processPage(
      book,
      pageNum,
      options,
      ctx,
    )
  }
}

async function executeBookSync(book: SyncBook, options: typeof syncOptions.value, ctx: AnalysisContext) {
  await syncBookToc(ctx.bookId, ctx.signal)
  ctx.signal.throwIfAborted()
  await cacheBookCover(book, options.cachePages, ctx)
  ctx.signal.throwIfAborted()

  const needAnalysis = options.analyzeSentences || options.analyzeWords

  if (needAnalysis && !ctx.progress.selectedPages && !ctx.retryPages) {
    await fetchAndHydrateServerCache(ctx)
  }

  const needPageContent = options.cachePages || needsOcr(options)

  if (needPageContent) {
    await processBookPages(book, options, ctx)
  }

  ctx.signal.throwIfAborted()
  const progress = ctx.progress

  if (book.type === 'manga' && needPageContent) {
    // Earlier pages can be evicted while the rest of the book is downloading.
    const audit = await getRepos().book.checkMangaCache(book.id, book.totalPages, {
      images: options.cachePages,
      ocr: needsOcr(options),
      pages: progress.selectedPages,
    })
    ctx.signal.throwIfAborted()
    progress.missing = [...new Set([...progress.missing, ...audit.missing])]
    progress.unrecognized = [...new Set([...progress.unrecognized, ...audit.unrecognized])].filter(num => !progress.missing.includes(num))
  }

  finishBookSync(ctx)
}

function finishBookSync(ctx: AnalysisContext) {
  const progress = ctx.progress
  const failed = new Set([...progress.missing, ...progress.unrecognized, ...progress.analysisFailed, ...progress.audioFailed])
  progress.pagesTotal = progress.selectedPages?.length ?? ctx.totalPages
  progress.pagesDone = Math.max(0, progress.pagesTotal - failed.size)

  if (failed.size) {
    syncState.value = 'error'
    syncErrorCode.value = 'PARTIAL_SYNC'
    progress.currentTask = [
      progress.missing.length ? i18n.global.t('manga.partial', { pages: progress.missing.join(', ') }) : '',
      progress.unrecognized.length ? i18n.global.t('manga.ocrMissing', { pages: progress.unrecognized.join(', ') }) : '',
      progress.analysisFailed.length ? i18n.global.t('bookInfo.analysisFailed', { pages: progress.analysisFailed.join(', ') }) : '',
      progress.audioFailed.length ? i18n.global.t('bookInfo.audioFailed', { pages: progress.audioFailed.join(', ') }) : '',
    ].filter(Boolean).join(' · ')
  }
  else {
    syncState.value = 'finished'
    ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.completed')
  }
}

function handleSyncFailure(e: unknown) {
  const err = e as Error

  if (err.message === 'Aborted' || err.name === 'AbortError') {
    syncState.value = 'idle'
    syncErrorCode.value = null
  }
  else {
    syncState.value = 'error'

    if (isTokenLimitError(err)) {
      syncErrorCode.value = 'TOKEN_LIMIT_EXCEEDED'
      syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.tokenLimitExceeded')
    }
    else {
      syncErrorCode.value = (err as Error & { code?: string }).code || 'UNKNOWN_ERROR'
      syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.error', {
        message: err.message,
      })
    }
  }
}

function uniqueSyncPages(pages: number[] | undefined, isValid: (page: number) => boolean) {
  return pages && [...new Set(pages)].filter(isValid)
}

function resolveSyncPages(book: SyncBook, options: BookSyncOptions) {
  const validPage = (page: number) => Number.isInteger(page) && page > 0 && page <= book.totalPages
  const selectedPages = uniqueSyncPages(options.selectedPages, validPage)?.sort((a, b) => a - b)
  const allowed = selectedPages && new Set(selectedPages)
  const retryPages = uniqueSyncPages(options.retryPages, validPage)?.filter(num => allowed?.has(num) ?? true)
  const pagesTotal = retryPages?.length ?? selectedPages?.length ?? book.totalPages

  if (pagesTotal)
    return { selectedPages, retryPages, pagesTotal }
}

function resolveSyncOptions(book: SyncBook, options: BookSyncOptions) {
  return {
    cachePages: options.cachePages,
    cacheOcr: book.type === 'manga' && !!options.cacheOcr,
    analyzeSentences: options.analyzeSentences,
    analyzeWords: !!options.analyzeWords,
    ttsSentences: !!options.ttsSentences,
    ttsWords: !!options.ttsWords,
  }
}

export async function startWholeBookSync(book: SyncBook | null | undefined, options: BookSyncOptions, notificationOptions?: SyncProgressNotificationOptions): Promise<void> {
  if (!book || syncState.value === 'running')
    return

  const selection = resolveSyncPages(book, options)

  if (!selection)
    return

  const { selectedPages, retryPages, pagesTotal } = selection
  const bookId = book.id
  const { trackEvent } = useTracking()
  syncOptions.value = resolveSyncOptions(book, options)

  trackEvent('book_sync_started', { ...syncOptions.value })

  syncState.value = 'running'
  syncAbortController = new AbortController()
  const signal = syncAbortController.signal

  const settingsStore = useGlobalSettingsStore()
  const batchSize = settingsStore.useCustomLlm ? 1 : 5
  const concurrencyLimit = batchSize

  syncProgress.value = {
    bookId,
    selectedPages,
    analysisFailed: [],
    audioFailed: [],
    missing: [],
    unrecognized: [],
    pagesTotal,
    pagesDone: 0,
    sentencesTotal: 0,
    sentencesDone: 0,
    sentencesFromCache: 0,
    wordsTotal: 0,
    wordsDone: 0,
    wordsFromCache: 0,
    ttsTotal: 0,
    ttsDone: 0,
    ttsFromCache: 0,
    totalPreloadedCache: 0,
    currentTask: i18n.global.t('bookInfo.syncTask.preparing'),
  }

  syncActivity.value = { phase: 'preparing', currentPage: 0 }
  startSyncProgressNotification(notificationOptions)

  const ctx: AnalysisContext = {
    progress: syncProgress.value,
    activity: syncActivity.value,
    retryPages,
    bookId,
    language: book.language,
    totalPages: book.totalPages,
    signal,
    batchSize,
    concurrencyLimit,
  }

  try {
    syncErrorCode.value = null
    await executeBookSync(book, syncOptions.value, ctx)
  }
  catch (e) {
    if (syncAbortController?.signal === signal)
      handleSyncFailure(e)
  }
  finally {
    if (syncAbortController?.signal === signal) {
      syncAbortController = null
      await stopSyncProgressNotification()
    }
  }
}
