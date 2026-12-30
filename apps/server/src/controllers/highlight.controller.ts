import { CreateHighlightRequestSchema, UpdateHighlightRequestSchema } from '@injurka/insight-book-contracts'
import { Elysia, t } from 'elysia'
import { highlightService } from '../services/highlight.service'
import { userEventService } from '../services/user-event.service'
import { authPlugin } from '../utils/auth'
import { cachePlugin } from '../utils/cache'
import { handleElysiaError } from '../utils/errors'
import { extractIdempotencyKey } from '../utils/idempotency'

export const highlightRouter = new Elysia({ prefix: '/api/highlights' })
  .use(authPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .get('/', async ({ query, userId }) => {
    const bookId = query.bookId ? Number(query.bookId) : undefined

    return highlightService.getHighlights(userId, bookId)
  }, {
    cache: 'shortPrivate',
    query: t.Optional(t.Object({
      bookId: t.Optional(t.String()),
    })),
  })
  .post('/', async ({ body, userId, request }) => {
    const { highlight, created } = await highlightService.createOnce(userId, body, extractIdempotencyKey(request))

    if (created)
      void userEventService.recordServerEvent(userId, 'highlight_created', { bookId: body.bookId })

    return highlight
  }, {
    body: CreateHighlightRequestSchema,
  })
  .put('/:id', async ({ params, body, userId }) => {
    return highlightService.updateHighlight(Number(params.id), userId, body)
  }, {
    params: t.Object({ id: t.String() }),
    body: UpdateHighlightRequestSchema,
  })
  .delete('/:id', async ({ params, userId }) => {
    return highlightService.deleteHighlight(Number(params.id), userId)
  }, {
    params: t.Object({ id: t.String() }),
  })
