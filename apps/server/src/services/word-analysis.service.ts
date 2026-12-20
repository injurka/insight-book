import type { BatchAnalysisRequest, BatchAnalysisResponse, GeneratedWordExamples, LlmAnalysis, LlmConfig, ModelMessage, WordAutoFillResponse } from '../types'
import { LlmAnalysisSchema } from '@injurka/insight-book-contracts'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { compressData, decompressData } from '~/utils/compression'
import { hashSentence, isOldFormatAnalysis, isValidWordForLanguage, parseLlmJson } from '~/utils/helpers'
import { callLlmJsonWithRetry } from '~/utils/llm-api'
import { singleflight } from '~/utils/singleflight'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import * as schema from '../db/schema'
import { getBatchSystemPrompt, getSystemPrompt, getWordAutoFillPrompt, getWordExamplesPrompt } from '../prompts'
import { getAiConfig } from '../utils/ai-config'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'
import { readWordAnalysisRevision } from '../utils/word-analysis-revision'
import { audit } from './admin-audit'
import { adminService } from './admin.service'
import { recordCache } from './ai-metrics'
import { checkTokenLimit } from './limits.service'
import { trackConfiguredUsage } from './token.service'

interface AnalysisGenerationOptions {
  type: 'sentence' | 'word'
  context?: string
  refresh?: boolean
  expectedWordAnalysis?: Buffer
  localOnly?: boolean
}

async function fetchAndCacheSentenceAnalysis(
  userId: number,
  sentence: string,
  language: string,
  targetLang: string,
  hash: string,
  config: LlmConfig,
  {
    type,
    context,
    refresh,
    expectedWordAnalysis,
    localOnly,
  }: AnalysisGenerationOptions,
): Promise<LlmAnalysis> {
  // Повторная проверка кэша на случай, если параллельный запрос только что завершился
  const regenerateWord = type === 'word' && refresh
  const freshCached = regenerateWord || localOnly
    ? undefined
    : await db.query.llmCache.findFirst({ where: eq(schema.llmCache.sentenceHash, hash) })

  if (freshCached && !refresh) {
    try {
      const p = JSON.parse(decompressData(freshCached.analysis))

      if (!isOldFormatAnalysis(p)) {
        return p as LlmAnalysis
      }
    }
    catch { }
  }

  await checkTokenLimit(userId)

  if (!config.url)
    throw new AppError(500, ERROR_CODES.SYSTEM.LLM_NOT_CONFIGURED, 'LLM API not configured')

  const messages: ModelMessage[] = [
    { role: 'system', content: getSystemPrompt(language, targetLang, type) },
    { role: 'user', content: `Текст: ${sentence}${context ? `\nКонтекст: ${context}` : ''}` },
  ]

  const modelsToTry = [config.model, config.fallbackModel].filter(Boolean) as string[]
  let lastError: Error | null = null

  for (const model of modelsToTry) {
    try {
      const { parsed } = await callLlmJsonWithRetry<LlmAnalysis>(
        model,
        messages,
        0.3,
        AbortSignal.timeout(60000),
        config,
        raw => refresh ? parseRegeneratedAnalysis(raw, regenerateWord ? undefined : sentence) : parseLlmJson<LlmAnalysis>(raw),
        (usage, rawText, messagesUsed) => {
          trackConfiguredUsage(
            config,
            userId,
            regenerateWord ? 'regenerate_word_analysis' : 'analyze_sentence',
            model,
            usage.promptTokens,
            usage.completionTokens,
            JSON.stringify(messagesUsed, null, 2),
            rawText,
          )
        },
      )

      if (isOldFormatAnalysis(parsed)) {
        logger.warn({ parsed }, `[LLM] Model [${model}] returned old format analysis, trying next model...`)
        continue
      }

      // Никогда не записываем ответы пользовательского BYOK LLM в глобальный общий кэш,
      // чтобы исключить отравление кэша (cache poisoning) и межпользовательский XSS.
      if (!config.isCustom && !localOnly) {
        const compressedAnalysis = compressData(JSON.stringify(parsed))

        if (expectedWordAnalysis) {
          const [updated] = await db.update(schema.llmCache)
            .set({ analysis: compressedAnalysis })
            .where(and(eq(schema.llmCache.sentenceHash, hash), eq(schema.llmCache.analysis, expectedWordAnalysis)))
            .returning({ sentenceHash: schema.llmCache.sentenceHash })

          if (!updated)
            throw wordAnalysisChanged()

          return parsed
        }

        const [saved] = await db.insert(schema.llmCache).values({
          sentenceHash: hash,
          language,
          targetLanguage: targetLang,
          sentence,
          analysis: compressedAnalysis,
        }).onConflictDoUpdate({
          target: schema.llmCache.sentenceHash,
          set: {
            analysis: compressedAnalysis,
          },
          setWhere: regenerateWord ? undefined : freshCached ? eq(schema.llmCache.analysis, freshCached.analysis) : sql`false`,
        }).returning({ sentenceHash: schema.llmCache.sentenceHash })

        if (!saved) {
          const current = await db.query.llmCache.findFirst({ where: eq(schema.llmCache.sentenceHash, hash) })

          if (current)
            return LlmAnalysisSchema.parse(JSON.parse(decompressData(current.analysis)))
        }
      }

      return parsed
    }
    catch (e) {
      if (e instanceof AppError)
        throw e

      lastError = e as Error
      logger.warn({ err: lastError }, `[LLM] Failed with model [${model}]:`)
    }
  }

  logger.error({ err: lastError }, '[LLM] All models failed for sentence analysis')
  throw new AppError(500, ERROR_CODES.SYSTEM.LLM_ERROR, 'Не удалось получить валидный ответ от ИИ')
}

function parseRegeneratedAnalysis(raw: string, sentence?: string): LlmAnalysis {
  const parsed = parseLlmJson<Record<string, unknown>>(raw)
  const analysis = LlmAnalysisSchema.parse(parsed)

  if (isOldFormatAnalysis(parsed) || !analysis.translation.trim())
    throw new TypeError('Expected a valid analysis with a translation')

  if (sentence) {
    const text = sentence.normalize('NFC')
    const rules = parsed.grammarRules
    const validRules = analysis.grammarRules.every(({ pattern, explanation, example }) =>
      pattern.trim() && explanation.trim() && example.trim() && text.includes(example.trim().normalize('NFC')))

    if (!Array.isArray(rules) || rules.length !== analysis.grammarRules.length || !validRules)
      throw new TypeError('Each grammar rule must have a pattern, an explanation, and a verbatim example from the sentence')
  }

  return analysis
}

function assertValidAnalysisWord(word: string, language: string) {
  if (!isValidWordForLanguage(word, language, { allowLatinFallback: true }))
    throw new AppError(400, ERROR_CODES.ANALYSIS.INVALID_WORD, `«${word}» — не похоже на слово языка "${language}"`)
}

function wordAnalysisChanged() {
  return new AppError(409, ERROR_CODES.ANALYSIS.WORD_ANALYSIS_CHANGED, 'Word analysis has changed')
}

export async function regenerateWordAnalysis(
  userId: number,
  word: string,
  language: string,
  targetLanguage: string,
  expectedRevision?: string,
): Promise<LlmAnalysis> {
  assertValidAnalysisWord(word, language)
  const hash = hashSentence(word, language, targetLanguage)

  return singleflight.do(`analysis:regenerate:${hash}:${expectedRevision ?? ''}`, async () => {
    let expectedAnalysis: Buffer | undefined

    if (expectedRevision) {
      const current = await db.query.llmCache.findFirst({ where: eq(schema.llmCache.sentenceHash, hash) })

      if (!current || readWordAnalysisRevision(current.analysis)?.revision !== expectedRevision)
        throw wordAnalysisChanged()

      expectedAnalysis = current.analysis
    }

    const result = await fetchAndCacheSentenceAnalysis(
      userId,
      word,
      language,
      targetLanguage,
      hash,
      getAiConfig().llm,
      { type: 'word', refresh: true, expectedWordAnalysis: expectedAnalysis },
    )
    await audit(
      db,
      userId,
      'analysis',
      hash,
      'regenerate',
      { revision: expectedRevision },
      { revision: readWordAnalysisRevision(compressData(JSON.stringify(result)))?.revision },
    )

    return result
  })
}

export async function analyzeSentence(
  userId: number,
  bookId: number,
  sentence: string,
  language: string,
  targetLang: string,
  config: LlmConfig,
  context?: string,
  type: 'sentence' | 'word' = 'sentence',
  refresh = false,
): Promise<LlmAnalysis> {
  // Слово должно принадлежать заявленному языку — отсекаем мусор до LLM и кэша.
  // Интерактивный запрос (клик пользователя): латиница разрешена как фолбэк —
  // в книгах не на латинице встречаются бренды/сленг («Wi-Fi», «OK»), пользователь
  // кликнул по слову осознанно, жжёт токены только на себя.
  if (type === 'word')
    assertValidAnalysisWord(sentence, language)

  const refreshSentence = type === 'sentence' && refresh

  if (refreshSentence)
    await adminService.assertAdmin(userId)

  // A text that can also be requested as a word shares its key with the dictionary cache.
  const localOnly = refreshSentence && isValidWordForLanguage(sentence, language, { allowLatinFallback: true })
  const hash = hashSentence(sentence, language, targetLang)

  const cached = refreshSentence
    ? undefined
    : await db.query.llmCache.findFirst({
        where: eq(schema.llmCache.sentenceHash, hash),
      })

  if (cached) {
    try {
      const parsed = JSON.parse(decompressData(cached.analysis))

      if (!isOldFormatAnalysis(parsed)) {
        if (bookId) {
          await db.insert(schema.bookLlmCache).values({
            bookId,
            sentenceHash: hash,
            type,
          }).onConflictDoNothing()
        }

        void recordCache('analyze_sentence', 1, 0)

        return parsed as LlmAnalysis
      }
    }
    catch { }
  }

  if (!refreshSentence)
    void recordCache('analyze_sentence', 0, 1)

  const cacheKey = config.isCustom
    ? `analysis:custom:${userId}:${hash}`
    : `analysis:${hash}`
  const flightKey = refreshSentence ? `${cacheKey}:refresh` : cacheKey

  const parsed = await singleflight.do(flightKey, () =>
    fetchAndCacheSentenceAnalysis(
      userId,
      sentence,
      language,
      targetLang,
      hash,
      config,
      { type, context, refresh: refreshSentence, localOnly },
    ))

  if (bookId && !config.isCustom && !localOnly) {
    await db.insert(schema.bookLlmCache).values({
      bookId,
      sentenceHash: hash,
      type,
    }).onConflictDoNothing()
  }

  return parsed
}

export async function checkCacheBatch(
  bookId: number,
  items: { text: string, type: 'sentence' | 'word' }[],
  language: string,
  targetLang: string,
) {
  if (!items.length)
    return []

  const uniqueTexts = Array.from(new Set(items.map(i => i.text)))
  const hashes = uniqueTexts.map(s => hashSentence(s, language, targetLang))

  const cachedDocs = await db.query.llmCache.findMany({
    where: inArray(schema.llmCache.sentenceHash, hashes),
  })

  const results: { sentence: string, analysis: LlmAnalysis }[] = []
  const bookCacheInserts: { bookId: number, sentenceHash: string, type: 'sentence' | 'word' }[] = []

  const cacheMap = new Map(cachedDocs.map(d => [d.sentenceHash, decompressData(d.analysis)]))

  for (const item of items) {
    const hash = hashSentence(item.text, language, targetLang)
    const cachedAnalysisStr = cacheMap.get(hash)

    if (cachedAnalysisStr) {
      try {
        const parsed = JSON.parse(cachedAnalysisStr)

        if (!isOldFormatAnalysis(parsed)) {
          bookCacheInserts.push({ bookId, sentenceHash: hash, type: item.type })
          results.push({ sentence: item.text, analysis: parsed })
        }
      }
      catch { }
    }
  }

  if (bookCacheInserts.length > 0) {
    await db.insert(schema.bookLlmCache).values(bookCacheInserts).onConflictDoNothing()
  }

  return results
}

async function fetchWordExamples(
  userId: number,
  word: string,
  language: string,
  targetLang: string,
  config: LlmConfig,
): Promise<GeneratedWordExamples> {
  await checkTokenLimit(userId)

  if (!config.url)
    throw new AppError(500, ERROR_CODES.SYSTEM.LLM_NOT_CONFIGURED, 'LLM API not configured')

  const messages: ModelMessage[] = [
    { role: 'system', content: getWordExamplesPrompt(language, targetLang) },
    { role: 'user', content: `Слово: ${word}` },
  ]

  const modelsToTry = [config.model, config.fallbackModel].filter(Boolean) as string[]
  let lastError: Error | null = null

  for (const model of modelsToTry) {
    try {
      const { parsed } = await callLlmJsonWithRetry<GeneratedWordExamples>(
        model,
        messages,
        0.4,
        AbortSignal.timeout(60000),
        config,
        raw => parseLlmJson<GeneratedWordExamples>(raw),
        (usage, rawText, messagesUsed) => {
          trackConfiguredUsage(
            config,
            userId,
            'dict_examples',
            model,
            usage.promptTokens,
            usage.completionTokens,
            JSON.stringify(messagesUsed, null, 2),
            rawText,
          )
        },
      )

      return parsed
    }
    catch (e) {
      if (e instanceof AppError)
        throw e

      lastError = e as Error
      logger.warn({ err: lastError }, `[LLM] Failed with model [${model}]:`)
    }
  }

  logger.error({ err: lastError }, '[LLM] All models failed for word examples')
  throw new AppError(500, ERROR_CODES.SYSTEM.LLM_ERROR, 'LLM error')
}

export async function generateWordExamples(
  userId: number,
  word: string,
  language: string,
  targetLang: string,
  config: LlmConfig,
): Promise<GeneratedWordExamples> {
  const scopePrefix = config.isCustom ? `custom:${userId}:` : ''
  const flightKey = `word_examples:${scopePrefix}${(language || 'en').toLowerCase()}:${(targetLang || 'ru').toLowerCase()}:${word.trim().toLowerCase()}`

  return singleflight.do(flightKey, () => fetchWordExamples(
    userId,
    word,
    language,
    targetLang,
    config,
  ))
}

async function fetchWordAutoFill(
  userId: number,
  word: string,
  language: string,
  targetLang: string,
  config: LlmConfig,
): Promise<WordAutoFillResponse> {
  await checkTokenLimit(userId)

  if (!config.url)
    throw new AppError(500, ERROR_CODES.SYSTEM.LLM_NOT_CONFIGURED, 'LLM API not configured')

  const messages: ModelMessage[] = [
    { role: 'system', content: getWordAutoFillPrompt(language, targetLang) },
    { role: 'user', content: `Слово: ${word}` },
  ]

  const modelsToTry = [config.model, config.fallbackModel].filter(Boolean) as string[]
  let lastError: Error | null = null

  for (const model of modelsToTry) {
    try {
      const { parsed } = await callLlmJsonWithRetry<WordAutoFillResponse>(
        model,
        messages,
        0.4,
        AbortSignal.timeout(60000),
        config,
        raw => parseLlmJson<WordAutoFillResponse>(raw),
        (usage, rawText, messagesUsed) => {
          trackConfiguredUsage(
            config,
            userId,
            'dict_autofill',
            model,
            usage.promptTokens,
            usage.completionTokens,
            JSON.stringify(messagesUsed, null, 2),
            rawText,
          )
        },
      )

      return parsed
    }
    catch (e) {
      if (e instanceof AppError)
        throw e

      lastError = e as Error
      logger.warn({ err: lastError }, `[LLM] Failed with model [${model}]:`)
    }
  }

  logger.error({ err: lastError }, '[LLM] All models failed for word autofill')
  throw new AppError(500, ERROR_CODES.SYSTEM.LLM_ERROR, 'LLM error')
}

export async function generateWordAutoFill(
  userId: number,
  word: string,
  language: string,
  targetLang: string,
  config: LlmConfig,
): Promise<WordAutoFillResponse> {
  const configHash = new Bun.CryptoHasher('sha256').update(JSON.stringify(config)).digest('hex')
  const flightKey = `word_autofill:${userId}:${configHash}:${(language || 'en').toLowerCase()}:${(targetLang || 'ru').toLowerCase()}:${word.trim().toLowerCase()}`

  return singleflight.do(flightKey, () => fetchWordAutoFill(
    userId,
    word,
    language,
    targetLang,
    config,
  ))
}

export async function analyzeBatch(
  userId: number,
  bookId: number,
  items: BatchAnalysisRequest[],
  language: string,
  targetLang: string,
  config: LlmConfig,
): Promise<BatchAnalysisResponse[]> {
  // Слова не из заявленного языка пропускаем молча (клиент фильтрует до отправки,
  // здесь это страховка): не жжём токены, не засоряем кэш и не роняем весь батч.
  const validItems = items.filter((item) => {
    if (item.type === 'word' && !isValidWordForLanguage(item.sentence, language)) {
      logger.warn({ word: item.sentence, language }, '[LLM Batch] Skipping invalid word')

      return false
    }

    return true
  })

  if (validItems.length === 0)
    return []

  const results: BatchAnalysisResponse[] = []
  const missingItems: BatchAnalysisRequest[] = []

  const itemHashes = validItems.map(item => ({
    ...item,
    hash: hashSentence(item.sentence, language, targetLang),
  }))

  const hashesToFind = itemHashes.map(i => i.hash)

  const cachedDocs = hashesToFind.length > 0
    ? await db.query.llmCache.findMany({
        where: inArray(schema.llmCache.sentenceHash, hashesToFind),
      })
    : []

  const cacheMap = new Map(cachedDocs.map(d => [d.sentenceHash, decompressData(d.analysis)]))
  const bookCacheInserts: { bookId: number, sentenceHash: string, type: 'sentence' | 'word' }[] = []

  for (const item of itemHashes) {
    const cachedAnalysisStr = cacheMap.get(item.hash)

    if (cachedAnalysisStr) {
      try {
        const parsed = JSON.parse(cachedAnalysisStr)

        if (!isOldFormatAnalysis(parsed)) {
          bookCacheInserts.push({ bookId, sentenceHash: item.hash, type: item.type || 'sentence' })
          results.push({ id: item.id, analysis: parsed })
          continue
        }
      }
      catch { }
    }

    missingItems.push(item)
  }

  if (bookCacheInserts.length > 0) {
    await db.insert(schema.bookLlmCache).values(bookCacheInserts).onConflictDoNothing()
  }

  void recordCache('analyze_batch', results.length, missingItems.length)

  if (missingItems.length === 0)
    return results

  await checkTokenLimit(userId)

  const payload = missingItems.map(({ id, type = 'sentence', sentence: text, context }) => ({ id, type, text, context }))
  const messages: ModelMessage[] = [
    { role: 'system', content: getBatchSystemPrompt(language, targetLang) },
    { role: 'user', content: JSON.stringify(payload) },
  ]

  const modelsToTry = [config.model, config.fallbackModel].filter(Boolean) as string[]

  for (const model of modelsToTry) {
    try {
      const { parsed: parsedArray } = await callLlmJsonWithRetry<BatchAnalysisResponse[]>(
        model,
        messages,
        0.2,
        AbortSignal.timeout(90000),
        config,
        (raw) => {
          const parsedData = parseLlmJson<Record<string, unknown>>(raw)
          const arr = Array.isArray(parsedData)
            ? parsedData
            : (parsedData.results || parsedData.items || parsedData.analysis || [])

          if (!Array.isArray(arr)) {
            throw new TypeError('Ожидался массив, но ИИ вернул не поддерживаемый формат')
          }

          return arr as BatchAnalysisResponse[]
        },
        (usage, rawText, messagesUsed) => {
          trackConfiguredUsage(
            config,
            userId,
            'analyze_batch',
            model,
            usage.promptTokens,
            usage.completionTokens,
            JSON.stringify(messagesUsed, null, 2),
            rawText,
          )
        },
      )

      const llmCacheInserts: { sentenceHash: string, language: string, targetLanguage: string, sentence: string, analysis: Buffer }[] = []
      const newBookCacheInserts: { bookId: number, sentenceHash: string, type: 'sentence' | 'word' }[] = []

      for (const res of parsedArray) {
        const originalItem = missingItems.find(m => m.id === res.id)

        if (originalItem) {
          const hash = hashSentence(originalItem.sentence, language, targetLang)

          llmCacheInserts.push({
            sentenceHash: hash,
            language,
            targetLanguage: targetLang,
            sentence: originalItem.sentence,
            analysis: compressData(JSON.stringify(res.analysis)),
          })
          newBookCacheInserts.push({ bookId, sentenceHash: hash, type: originalItem.type || 'sentence' })
        }

        results.push(res)
      }

      if (llmCacheInserts.length > 0 && !config.isCustom) {
        const previousRows = cachedDocs.filter(row => llmCacheInserts.some(item => item.sentenceHash === row.sentenceHash))

        await db.insert(schema.llmCache).values(llmCacheInserts).onConflictDoUpdate({
          target: schema.llmCache.sentenceHash,
          set: { analysis: sql`excluded.analysis` },
          // A newer analysis may have been saved while the batch was generating.
          setWhere: or(...previousRows.map(row => and(eq(schema.llmCache.sentenceHash, row.sentenceHash), eq(schema.llmCache.analysis, row.analysis)))) ?? sql`false`,
        })
        await db.insert(schema.bookLlmCache).values(newBookCacheInserts).onConflictDoNothing()
      }

      return results
    }
    catch (e) {
      if (e instanceof AppError)
        throw e

      logger.warn(e, `[LLM Batch] Failed with model [${model}]:`)
    }
  }

  return results
}
