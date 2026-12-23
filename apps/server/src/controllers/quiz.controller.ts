import { QuizGenerateRequestSchema, QuizSubmitRequestSchema } from '@injurka/insight-book-contracts'
import { Elysia, t } from 'elysia'
import { quizService } from '../services/quiz.service'
import { userEventService } from '../services/user-event.service'
import { authPlugin } from '../utils/auth'
import { runText } from '../utils/device-text'
import { handleElysiaError } from '../utils/errors'
import { normalizeLanguageCode } from '../utils/helpers'

export const quizRouter = new Elysia({ prefix: '/api/quiz' })
  .use(authPlugin)
  .onError(handleElysiaError)
  .get('/levels', async ({ userId, query }) => {
    const language = normalizeLanguageCode(query.language || 'zh')

    return await quizService.getQuizLevels(userId, language)
  }, {
    query: t.Object({ language: t.Optional(t.String()) }),
  })
  .post('/generate', async ({ userId, body, query, request }) => {
    return runText(request, userId, async (config) => {
      const targetLang = normalizeLanguageCode(query.targetLang || 'ru')
      const normalizedLang = normalizeLanguageCode(body.language)

      return await quizService.generateQuiz(
        userId,
        normalizedLang,
        targetLang,
        body.levelValue,
        config,
      )
    })
  }, {
    body: QuizGenerateRequestSchema,
    query: t.Object({ targetLang: t.Optional(t.String()) }),
  })
  .post('/submit', async ({ userId, body }) => {
    const normalizedLang = normalizeLanguageCode(body.language)
    const result = await quizService.submitQuiz(
      userId,
      normalizedLang,
      body.levelValue,
      body.score,
    )

    void userEventService.recordServerEvent(userId, 'quiz_completed', {
      language: normalizedLang,
      level: body.levelValue,
      score: body.score,
      passed: result.isPassed,
    })

    return result
  }, {
    body: QuizSubmitRequestSchema,
  })
