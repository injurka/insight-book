import { LearningRecordSchema } from '@injurka/insight-book-contracts'
import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import { Elysia, t } from 'elysia'
import { learningRepository } from '../repositories/learning.repository'
import { getLearningFeed, getReadingProfile } from '../services/learning.service'
import { authPlugin } from '../utils/auth'
import { cachePlugin } from '../utils/cache'
import { handleElysiaError } from '../utils/errors'

const language = t.String({ minLength: 1, maxLength: 35 })
const target = { targetLang: t.Optional(language) }
const params = t.Object({ plugin: t.Union([t.Literal('today'), t.Literal('reading-insights')]) })

export const learningController = new Elysia({ prefix: '/api/learning' })
  .use(authPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .get('/feed', ({ userId, query }) =>
    getLearningFeed(userId, normalizeLanguageCode(query.language), normalizeLanguageCode(query.targetLang || 'ru')), {
    query: t.Object({ ...target, language }),
    cache: 'shortPrivate',
  })
  .get('/books/:id', ({ userId, params, query }) =>
    getReadingProfile(userId, params.id, normalizeLanguageCode(query.targetLang || 'ru')), {
    params: t.Object({ id: t.Numeric({ minimum: 1 }) }),
    query: t.Object(target),
    cache: 'shortPrivate',
  })
  .get('/state/:plugin', ({ userId, params, query }) =>
    learningRepository.read({ userId, plugin: params.plugin, targetLanguage: normalizeLanguageCode(query.targetLang || 'ru') }), {
    params,
    query: t.Object(target),
    cache: 'shortPrivate',
  })
  .put('/state/:plugin', ({ userId, params, query, body }) =>
    learningRepository.write({ userId, plugin: params.plugin, targetLanguage: normalizeLanguageCode(query.targetLang || 'ru') }, body), {
    params,
    query: t.Object(target),
    body: LearningRecordSchema,
    cache: 'shortPrivate',
  })
