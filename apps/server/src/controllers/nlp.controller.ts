import type { PlainTextSentence } from '../services/nlp.service'
import { Elysia, t } from 'elysia'
import { authPlugin } from '../utils/auth'
import { handleElysiaError } from '../utils/errors'
import { createRateLimiter, getClientIp } from '../utils/rate-limit'
import { runWorkerTask } from '../workers/worker-client'

const nlpTokenizeLimiter = createRateLimiter(60, 60_000)

export const nlpController = new Elysia({ prefix: '/api/nlp' })
  .use(authPlugin)
  .onError(handleElysiaError)
  .post('/tokenize', async ({ userId, body, request }) => {
    nlpTokenizeLimiter(`nlp-tokenize:${userId}:${getClientIp(request)}`)

    const { text, language, baseSentId = 0 } = body

    if (!text || !text.trim()) {
      return { sentences: [] }
    }

    return await runWorkerTask<{ sentences: PlainTextSentence[] }>('tokenizePlainText', {
      text,
      language,
      baseSentId,
    })
  }, {
    body: t.Object({
      text: t.String({ maxLength: 20_000 }),
      language: t.String({ minLength: 1, maxLength: 32 }),
      baseSentId: t.Optional(t.Number()),
    }),
  })
