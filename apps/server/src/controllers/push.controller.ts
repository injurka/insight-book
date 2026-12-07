import { Elysia, t } from 'elysia'
import { pushService } from '../services/push.service'
import { userEventService } from '../services/user-event.service'
import { authPlugin } from '../utils/auth'
import { handleElysiaError } from '../utils/errors'

export const pushRouter = new Elysia({ prefix: '/api/push' })
  .use(authPlugin)
  .onError(handleElysiaError)
  .get('/vapid-public-key', async () => {
    return pushService.getVapidKey()
  })
  .post('/subscribe', async ({ body, userId }) => {
    const result = await pushService.subscribeWebPush(userId, body.endpoint, body.keys)

    void userEventService.recordServerEvent(userId, 'push_subscribed')

    return result
  }, {
    body: t.Object({
      endpoint: t.String({ minLength: 1, maxLength: 2048 }),
      keys: t.Object({
        p256dh: t.String({ minLength: 1, maxLength: 512 }),
        auth: t.String({ minLength: 1, maxLength: 512 }),
      }),
    }),
  })
  .post('/unsubscribe', async ({ body, userId }) => {
    return pushService.unsubscribeWebPush(userId, body.endpoint || '')
  }, {
    body: t.Object({
      endpoint: t.Optional(t.String()),
    }),
  })
  .put('/settings', async ({ userId, body }) => {
    const targetDeckId = body.targetDeckId === 'all'
      ? 'all'
      : (typeof body.targetDeckId === 'number'
          ? body.targetDeckId
          : (body.targetDeckId ? Number(body.targetDeckId) : undefined))

    return pushService.updatePushSettings(userId, {
      ...body,
      targetDeckId,
    })
  }, {
    body: t.Object({
      targetDeckId: t.Optional(t.Union([t.String(), t.Number()])),
      timeStart: t.Optional(t.String()),
      timeEnd: t.Optional(t.String()),
      timezone: t.Optional(t.String()),
      uiLanguage: t.Optional(t.String({ maxLength: 16 })),
      pushCount: t.Optional(t.Integer({ minimum: 0, maximum: 10 })),
    }),
  })
