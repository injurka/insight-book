import { Elysia, t } from 'elysia'
import { activityService } from '../services/activity.service'
import { userEventService } from '../services/user-event.service'
import { optionalAuthPlugin } from '../utils/auth'
import { cachePlugin } from '../utils/cache'
import { handleElysiaError } from '../utils/errors'
import { withIdempotency } from '../utils/idempotency'

export const activityRouter = new Elysia({ prefix: '/api/activity' })
  .use(optionalAuthPlugin)
  .use(cachePlugin)
  .onError(handleElysiaError)
  .get('/stats', async ({ userId }) => {
    return await activityService.getActivityStats(userId!)
  }, { requireAuth: true, cache: 'shortPrivate' })
  .get('/tokens', async ({ userId, query }) => {
    return await activityService.getTokenUsage(userId!, query.period)
  }, {
    requireAuth: true,
    cache: 'shortPrivate',
    query: t.Object({
      period: t.Optional(t.String()),
    }),
  })
  .post('/heartbeat', async ({ userId, body, request }) => {
    const occurredAt = new Date(Math.min(Date.now(), body.occurredAt ? Date.parse(body.occurredAt) : Date.now()))

    return withIdempotency({ userId: userId!, request, method: 'POST', path: '/api/activity/heartbeat' }, database =>
      activityService.recordHeartbeat(
        userId!,
        body.seconds,
        body.section,
        database,
        occurredAt,
      ))
  }, {
    requireAuth: true,
    body: t.Object({
      occurredAt: t.Optional(t.String({ format: 'date-time' })),
      seconds: t.Number({ minimum: 1, maximum: 300 }),
      section: t.Optional(t.Union([
        t.Literal('reader'),
        t.Literal('srs'),
        t.Literal('library'),
        t.Literal('other'),
      ])),
    }),
  })
  .post('/events', async ({ userId, body }) => {
    return await userEventService.ingestClientEvents(userId!, body.events)
  }, {
    requireAuth: true,
    body: t.Object({
      events: t.Array(t.Object({
        event: t.String({ minLength: 1, maxLength: 64 }),
        meta: t.Optional(t.Nullable(t.Record(t.String(), t.Unknown()))),
        timestamp: t.Optional(t.Nullable(t.String())),
      }), { maxItems: 50 }),
    }),
  })
