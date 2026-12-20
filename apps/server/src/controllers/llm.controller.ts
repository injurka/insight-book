import type { ModelMessage } from '../types'
import type { TokenUsage } from '../utils/llm-api'
import { WordAnalysisFeedbackReasonSchema } from '@injurka/insight-book-contracts'
import { Elysia, t } from 'elysia'
import { ERROR_CODES } from '../constants/error-codes'
import { adminService } from '../services/admin.service'
import { checkTokenLimit } from '../services/limits.service'
import { trackConfiguredUsage } from '../services/token.service'
import { userEventService } from '../services/user-event.service'
import { wordAnalysisFeedbackService } from '../services/word-analysis-feedback.service'
import { analyzeSentence, regenerateWordAnalysis } from '../services/word-analysis.service'
import { authPlugin } from '../utils/auth'
import { AppError, handleElysiaError } from '../utils/errors'
import { extractLlmConfig, normalizeLanguageCode, parseLlmJson } from '../utils/helpers'
import { callLlmApi, callLlmJsonWithRetry } from '../utils/llm-api'
import { logger } from '../utils/logger'
import { createRateLimiter, getClientIp } from '../utils/rate-limit'

const llmLimiter = createRateLimiter(60, 60_000)
const feedbackLimiter = createRateLimiter(120, 60_000)
const wordAnalysisTarget = {
  word: t.String({ minLength: 1, maxLength: 600 }),
  language: t.String({ minLength: 1, maxLength: 32 }),
  targetLanguage: t.String({ minLength: 1, maxLength: 32 }),
}
const revision = t.String({ pattern: '^[a-f0-9]{64}$' })

export const llmController = new Elysia({ prefix: '/api/llm' })
  .use(authPlugin)
  .onError(handleElysiaError)
  .post('/generate', async ({ userId, body, request }) => {
    llmLimiter(`llm:${userId}:${getClientIp(request)}`)
    await checkTokenLimit(userId)
    const config = extractLlmConfig(request)

    if (!config.url)
      throw new AppError(500, ERROR_CODES.SYSTEM.LLM_NOT_CONFIGURED, 'LLM API not configured')

    const messages: ModelMessage[] = []

    if (body.messages && body.messages.length > 0) {
      for (const m of body.messages) {
        messages.push({ role: m.role, content: m.content })
      }
    }
    else {
      if (body.systemPrompt) {
        messages.push({ role: 'system', content: body.systemPrompt })
      }

      if (body.prompt) {
        messages.push({ role: 'user', content: body.prompt })
      }
    }

    if (messages.length === 0) {
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'No prompt or messages provided')
    }

    const action = body.action || 'llm_generate'
    const temperature = body.temperature ?? 0.3
    const isJson = body.json ?? true
    const modelsToTry = [config.model, config.fallbackModel].filter(Boolean) as string[]
    let lastError: Error | null = null

    for (const model of modelsToTry) {
      try {
        if (isJson) {
          const { parsed, usage } = await callLlmJsonWithRetry<unknown>(
            model,
            messages,
            temperature,
            AbortSignal.timeout(90000),
            config,
            raw => parseLlmJson<unknown>(raw),
            (tokenUsage: TokenUsage, rawText: string, messagesUsed: ModelMessage[]) => {
              trackConfiguredUsage(
                config,
                userId,
                action,
                model,
                tokenUsage.promptTokens,
                tokenUsage.completionTokens,
                JSON.stringify(messagesUsed, null, 2),
                rawText,
              )
            },
          )

          return {
            success: true,
            data: parsed,
            usage,
          }
        }

        const { text, usage } = await callLlmApi(
          model,
          messages,
          temperature,
          AbortSignal.timeout(90000),
          config,
          false,
        )

        trackConfiguredUsage(
          config,
          userId,
          action,
          model,
          usage.promptTokens,
          usage.completionTokens,
          JSON.stringify(messages, null, 2),
          text,
        )

        return {
          success: true,
          text,
          usage,
        }
      }
      catch (e) {
        if (e instanceof AppError)
          throw e

        lastError = e as Error
        logger.warn({ err: lastError }, `[LLM Generate Controller] Failed with model [${model}]:`)
      }
    }

    logger.error({ err: lastError }, '[LLM Generate Controller] All models failed')
    throw new AppError(500, ERROR_CODES.SYSTEM.LLM_ERROR, 'LLM generation failed')
  }, {
    body: t.Object({
      action: t.Optional(t.String()),
      prompt: t.Optional(t.String()),
      systemPrompt: t.Optional(t.String()),
      messages: t.Optional(t.Array(t.Object({
        role: t.Union([t.Literal('system'), t.Literal('user'), t.Literal('assistant')]),
        content: t.String(),
      }))),
      json: t.Optional(t.Boolean()),
      temperature: t.Optional(t.Number()),
    }),
  })
  .post('/analyze', async ({ userId, body, request }) => {
    llmLimiter(`llm:${userId}:${getClientIp(request)}`)
    const {
      sentence,
      language,
      targetLang,
      targetLanguage,
      context,
      type = 'sentence',
      refresh,
    } = body
    const config = extractLlmConfig(request)

    return analyzeSentence(
      userId!,
      0,
      sentence,
      normalizeLanguageCode(language),
      targetLang || targetLanguage || 'ru',
      config,
      context || '',
      type,
      refresh,
    )
  }, {
    body: t.Object({
      sentence: t.String({ minLength: 1, maxLength: 600 }),
      language: t.String({ minLength: 1, maxLength: 32 }),
      targetLang: t.Optional(t.String({ maxLength: 32 })),
      targetLanguage: t.Optional(t.String({ maxLength: 32 })),
      context: t.Optional(t.String({ maxLength: 5000 })),
      type: t.Optional(t.Union([t.Literal('sentence'), t.Literal('word')])),
      refresh: t.Optional(t.Boolean()),
    }),
  })
  .get('/word-analysis/feedback', ({ userId, query, request, set }) => {
    feedbackLimiter(`word-analysis-feedback:${userId}:${getClientIp(request)}`)
    set.headers['cache-control'] = 'no-store'

    return wordAnalysisFeedbackService.getVote(userId, query)
  }, {
    query: t.Object({ ...wordAnalysisTarget, revision }),
  })
  .put('/word-analysis/feedback', async ({ userId, body, request }) => {
    feedbackLimiter(`word-analysis-feedback:${userId}:${getClientIp(request)}`)
    const result = await wordAnalysisFeedbackService.setVote(userId, body, body.vote)

    if (body.vote) {
      void userEventService.recordServerEvent(userId, 'word_analysis_feedback', {
        vote: body.vote,
        language: body.language,
      })
    }

    return result
  }, {
    body: t.Object({
      ...wordAnalysisTarget,
      revision,
      vote: t.Nullable(t.Union([t.Literal('up'), t.Literal('down')])),
    }),
  })
  .patch('/word-analysis/feedback', ({ userId, body, request }) => {
    feedbackLimiter(`word-analysis-feedback:${userId}:${getClientIp(request)}`)

    return wordAnalysisFeedbackService.setReason(userId, body, body.reason)
  }, {
    body: t.Object({
      ...wordAnalysisTarget,
      revision,
      reason: t.Nullable(t.Union(WordAnalysisFeedbackReasonSchema.options.map(value => t.Literal(value)))),
    }),
  })
  .post('/word-analysis/regenerate', async ({ userId, body, request }) => {
    await adminService.assertAdmin(userId)
    llmLimiter(`llm:${userId}:${getClientIp(request)}`)

    return regenerateWordAnalysis(
      userId,
      body.word,
      normalizeLanguageCode(body.language),
      body.targetLanguage,
      body.expectedRevision,
    )
  }, {
    body: t.Object({
      ...wordAnalysisTarget,
      expectedRevision: t.Optional(revision),
    }),
  })
