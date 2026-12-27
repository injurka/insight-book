import type { AnalysisContext, SyncBook, SyncOptions } from './book-sync-model'
import type { PagePayload } from '~/01.shared/types/models'
import { isValidWordForLanguage } from '@injurka/insight-book-language-utils'
import { v4 as uuidv4 } from 'uuid'
import { buildBookTtsCacheKey } from '~/01.shared/constants/tts'
import { i18n } from '~/01.shared/locales/i18n'
import { isTokenLimitError } from './book-sync-model'
import { extractPageData } from './book-sync-parser'

function countOccurrences(texts: string[]) {
  const counts = new Map<string, number>()

  for (const text of texts)
    counts.set(text, (counts.get(text) ?? 0) + 1)

  return counts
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
    const { repos } = ctx
    const remaining = countOccurrences(missingTexts)
    const unique = [...remaining.keys()]

    // Request just the gaps, bounded by both the page and the API batch limit.
    for (let offset = 0; offset < unique.length; offset += 32) {
      ctx.signal.throwIfAborted()
      const items = unique.slice(offset, offset + 32).map(text => ({ text, type }))
      const res = await repos.analysis.checkCache(
        ctx.bookId,
        items,
        ctx.language,
        ctx.signal,
      )
      ctx.signal.throwIfAborted()

      let count = 0

      for (const { sentence } of res.results) {
        count += remaining.get(sentence) ?? 0
        remaining.delete(sentence)
      }

      if (res.results.length && await repos.analysis.saveLocalAnalyses(res.results, ctx.language, ctx.targetLanguage)) {
        ctx.progress.totalPreloadedCache += res.results.length
        ctx.progress[doneKey] += count
        ctx.progress[cacheKey] += count
      }
    }

    const uncached = missingTexts.filter(text => remaining.has(text))
    missingTexts.splice(0, missingTexts.length, ...uncached)
  }
  catch (e) {
    if (ctx.signal.aborted || isTokenLimitError(e))
      throw e

    missingTexts.length = 0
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
  const { repos } = ctx
  ctx.activity.phase = type === 'sentence' ? 'sentences' : 'words'
  ctx.progress[totalKey] += texts.length
  const missingTexts: string[] = []

  const cached = await repos.analysis.getLocalAnalyses(texts, ctx.language, true)

  for (const text of texts) {
    if (cached.has(text)) {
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

        ctx.signal.throwIfAborted()
        const entries = itemsToAnalyze.flatMap((item) => {
          const analysis = byId.get(item.id)

          return analysis ? [{ sentence: item.sentence, analysis }] : []
        })

        if (entries.length && await repos.analysis.saveLocalAnalyses(entries, ctx.language, ctx.targetLanguage))
          ctx.progress[doneKey] += entries.length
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
  const { repos } = ctx
  ctx.activity.phase = 'audio'
  ctx.progress.ttsTotal += texts.length
  const ttsConcurrency = 3
  const { voice } = ctx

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

        ctx.signal.throwIfAborted()

        if (!cached) {
          const res = await repos.analysis.generateTts(
            ctx.bookId,
            text,
            voice,
            ctx.signal,
          )
          ctx.signal.throwIfAborted()

          if (!res.audioBase64 || !await repos.analysis.saveLocalTts(cacheKey, res.audioBase64, res.cache))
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
  options: SyncOptions,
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
  options: SyncOptions,
  ctx: AnalysisContext,
  pageNum: number,
): Promise<void> {
  if (!options.ttsSentences && !options.ttsWords)
    return

  const ttsItems = [...(options.ttsSentences ? sentences : []), ...(options.ttsWords ? words : [])]
  await generateTtsForTexts(ttsItems, ctx, pageNum)
}

export async function processPageLearning(
  book: SyncBook,
  pageNum: number,
  page: PagePayload,
  options: SyncOptions,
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
