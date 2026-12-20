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
  cacheOcr?: boolean
  retryPages?: number[]
  cachePages: boolean
  analyzeSentences: boolean
  analyzeWords?: boolean
  ttsSentences?: boolean
  ttsWords?: boolean
}

interface AnalysisContext {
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
  syncActivity.value.phase = 'serverCache'

  try {
    syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.downloadingServerCache')
    const settingsStore = useGlobalSettingsStore()
    const targetLang = settingsStore.appLanguage
    const res = await getRepos().analysis.getAllCacheAll(ctx.bookId, targetLang)

    if (res && res.results && res.results.length > 0) {
      syncProgress.value.totalPreloadedCache = res.results.length
      const CHUNK_SIZE = 50

      for (let i = 0; i < res.results.length; i += CHUNK_SIZE) {
        if (ctx.signal.aborted)
          throw new Error('Aborted')

        const chunk = res.results.slice(i, i + CHUNK_SIZE)
        await Promise.all(chunk.map(item => getRepos().analysis.saveLocalAnalysis(item.sentence, item.analysis, ctx.language)))

        syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.savingCache', {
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
async function syncBookToc(bookId: number): Promise<void> {
  try {
    const repos = getRepos()
    const toc = await repos.book.getToc(bookId)
    await repos.book.saveLocalToc(bookId, toc)
  }
  catch { }
}

/** Кэширует обложку книги локально, если её ещё нет. */
async function cacheBookCover(book: SyncBook, cachePages: boolean, signal: AbortSignal): Promise<void> {
  if (!cachePages || !book.coverUrl || book.localCoverUrl || signal.aborted)
    return

  const repos = getRepos()
  syncActivity.value.phase = 'cover'
  syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.cachingCover')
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
        await repos.analysis.saveLocalAnalysis(text, serverCached, ctx.language)
        syncProgress.value[doneKey]++
        syncProgress.value[cacheKey]++
        missingTexts.splice(j, 1)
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
  syncActivity.value.phase = type === 'sentence' ? 'sentences' : 'words'
  syncProgress.value[totalKey] += texts.length
  const missingTexts: string[] = []

  for (const text of texts) {
    const cached = await repos.analysis.getLocalAnalysis(text, ctx.language)

    if (cached) {
      syncProgress.value[doneKey]++
      syncProgress.value[cacheKey]++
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

        for (const result of res.results) {
          const item = itemsToAnalyze.find(it => it.id === result.id)

          if (item) {
            await repos.analysis.saveLocalAnalysis(item.sentence, result.analysis, ctx.language)
            syncProgress.value[doneKey]++
          }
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
    syncProgress.value.currentTask = i18n.global.t(taskKey, {
      page: pageNum,
      total: ctx.totalPages,
    })
  }
}

/** Генерирует TTS-аудио для предложений и слов страницы. */
async function generateTtsForTexts(texts: string[], ctx: AnalysisContext, pageNum: number): Promise<void> {
  const repos = getRepos()
  syncActivity.value.phase = 'audio'
  syncProgress.value.ttsTotal += texts.length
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
          await repos.analysis.saveLocalTts(cacheKey, res.audioBase64, res.cache)
        }
        else {
          syncProgress.value.ttsFromCache++
        }
      }
      catch (e: unknown) {
        const err = e as Error

        if (err.name === 'AbortError' || isTokenLimitError(e))
          throw err

        console.error('TTS Sync error:', e)
      }

      syncProgress.value.ttsDone++
    }))
    syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.generatingAudio', {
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
    syncProgress.value.missing.push(pageNum)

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

    syncProgress.value.unrecognized.push(page.pageNum)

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

  syncActivity.value = { phase: 'pages', currentPage: pageNum }
  syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.loadingContent', {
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

  const { sentences, words: rawWords } = extractPageData(page, {
    extractSentences: options.analyzeSentences || options.ttsSentences,
    extractWords: options.analyzeWords || options.ttsWords,
  })
  // Слова не из языка книги не анализируем и не озвучиваем (сервер их всё равно отклонит) —
  // фильтруем до подсчёта прогресса, чтобы счётчики не «застревали»
  const words = rawWords.filter(w => isValidWordForLanguage(w, book.language))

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
  syncProgress.value.pagesDone++
}

function needsOcr(options: typeof syncOptions.value) {
  return options.cacheOcr || options.analyzeSentences || options.analyzeWords || options.ttsSentences || options.ttsWords
}

async function processBookPages(book: SyncBook, options: typeof syncOptions.value, ctx: AnalysisContext): Promise<void> {
  const pages = ctx.retryPages ?? Array.from({ length: book.totalPages }, (_, i) => i + 1)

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
  await syncBookToc(ctx.bookId)
  await cacheBookCover(book, options.cachePages, ctx.signal)

  const needAnalysis = options.analyzeSentences || options.analyzeWords

  if (needAnalysis) {
    await fetchAndHydrateServerCache(ctx)
  }

  const needPageContent = options.cachePages || needsOcr(options)

  if (needPageContent) {
    await processBookPages(book, options, ctx)
  }

  ctx.signal.throwIfAborted()
  const progress = syncProgress.value

  if (book.type === 'manga' && needPageContent) {
    // Earlier pages can be evicted while the rest of the book is downloading.
    const audit = await getRepos().book.checkMangaCache(book.id, book.totalPages, { images: options.cachePages, ocr: needsOcr(options) })
    ctx.signal.throwIfAborted()
    progress.missing = [...new Set([...progress.missing, ...audit.missing])]
    progress.unrecognized = [...new Set([...progress.unrecognized, ...audit.unrecognized])].filter(num => !progress.missing.includes(num))
  }

  finishBookSync(book, ctx)
}

function finishBookSync(book: SyncBook, ctx: AnalysisContext) {
  const progress = syncProgress.value

  if (progress.missing.length || progress.unrecognized.length) {
    progress.pagesDone = Math.max(0, book.totalPages - progress.missing.length - progress.unrecognized.length)
    progress.pagesTotal = book.totalPages
    syncState.value = 'error'
    syncErrorCode.value = 'PARTIAL_SYNC'
    progress.currentTask = [
      progress.missing.length ? i18n.global.t('manga.partial', { pages: progress.missing.join(', ') }) : '',
      progress.unrecognized.length ? i18n.global.t('manga.ocrMissing', { pages: progress.unrecognized.join(', ') }) : '',
    ].filter(Boolean).join(' · ')
  }
  else {
    if (ctx.retryPages) {
      progress.pagesDone = book.totalPages
      progress.pagesTotal = book.totalPages
    }

    syncState.value = 'finished'
    syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.completed')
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

export async function startWholeBookSync(book: SyncBook | null | undefined, options: BookSyncOptions, notificationOptions?: SyncProgressNotificationOptions): Promise<void> {
  if (!book || syncState.value === 'running')
    return

  const bookId = book.id

  const { trackEvent } = useTracking()
  syncOptions.value = {
    cachePages: options.cachePages,
    cacheOcr: book.type === 'manga' && !!options.cacheOcr,
    analyzeSentences: options.analyzeSentences,
    analyzeWords: !!options.analyzeWords,
    ttsSentences: !!options.ttsSentences,
    ttsWords: !!options.ttsWords,
  }

  trackEvent('book_sync_started', { ...syncOptions.value })

  syncState.value = 'running'
  syncAbortController = new AbortController()
  const signal = syncAbortController.signal

  const settingsStore = useGlobalSettingsStore()
  const batchSize = settingsStore.useCustomLlm ? 1 : 5
  const concurrencyLimit = settingsStore.useCustomLlm ? 1 : 5

  syncProgress.value = {
    bookId,
    missing: [],
    unrecognized: [],
    pagesTotal: options.retryPages?.length ?? book.totalPages,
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
    retryPages: options.retryPages,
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
    handleSyncFailure(e)
  }
  finally {
    syncAbortController = null
    await stopSyncProgressNotification()
  }
}
