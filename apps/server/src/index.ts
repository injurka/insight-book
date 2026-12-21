/* eslint-disable perfectionist/sort-imports */

import { client, closeDatabases, databaseReady, db } from './db'
import { catalogClient } from './db/catalog'
import { Elysia } from 'elysia'
import { METRICS_TOKEN } from './config'
import { activityRouter } from './controllers/activity.controller'
import { adminRouter } from './controllers/admin.controller'
import { authRouter, authUploadsRouter } from './controllers/auth.controller'
import { learningController } from './controllers/learning.controller'
import { bookController, ttsController, uploadsController } from './controllers/book.controller'
import { catalogRouter } from './controllers/catalog.controller'
import { dictionaryController } from './controllers/dictionary.controller'
import { highlightRouter } from './controllers/highlight.controller'
import { llmController } from './controllers/llm.controller'
import { nlpController } from './controllers/nlp.controller'
import { pushRouter } from './controllers/push.controller'
import { quizRouter } from './controllers/quiz.controller'
import { subscriptionRouter } from './controllers/subscription.controller'
import { pluginRouter } from './controllers/user-plugin.controller'
import { createServer, stopServer } from './server'
import { configureAiMetrics, flushAiMetrics } from './services/ai-metrics'
import { recoverImports } from './services/manga-import.service'
import { initScheduler } from './services/scheduler.service'
import { handleElysiaError } from './utils/errors'
import { logger } from './utils/logger'
import { renderPrometheusMetrics } from './utils/metrics'
import { captureServerException, flushServerTelemetry, initServerTelemetry } from './utils/telemetry'
import { terminatePool } from './workers/worker-client'

initServerTelemetry()
configureAiMetrics(db)

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, '[Unhandled Rejection]')
  captureServerException(reason)
})

process.on('uncaughtException', (error) => {
  logger.error({ err: error }, '[Uncaught Exception]')
  captureServerException(error)
})

async function checkReadiness() {
  const [mainOk, catalogOk] = await Promise.all([
    client.execute('SELECT 1').then(() => true).catch(() => false),
    catalogClient.execute('SELECT 1').then(() => true).catch(() => false),
  ])

  return {
    ready: mainOk && catalogOk,
    db: mainOk ? 'ok' : 'error',
    catalogDb: catalogOk ? 'ok' : 'error',
  }
}

export const app = new Elysia()
  .onError(handleElysiaError)
  .use(bookController)
  .use(learningController)
  .use(subscriptionRouter)
  .use(ttsController)
  .use(uploadsController)
  .use(authRouter)
  .use(authUploadsRouter)
  .use(activityRouter)
  .use(quizRouter)
  .use(llmController)
  .use(nlpController)
  .use(pushRouter)
  .use(highlightRouter)
  .use(dictionaryController)
  .use(pluginRouter)
  .use(catalogRouter)
  .use(adminRouter)
  .get('/health', () => ({ status: 'ok', uptime: Math.floor(process.uptime()) }))
  .get('/health/live', () => ({ status: 'ok', uptime: Math.floor(process.uptime()) }))
  .get('/health/ready', async ({ set }) => {
    const status = await checkReadiness()

    if (!status.ready) {
      set.status = 503

      return { status: 'degraded', db: status.db, catalogDb: status.catalogDb }
    }

    return { status: 'ok', db: status.db, catalogDb: status.catalogDb }
  })
  .get('/metrics', ({ request, set }) => {
    if (METRICS_TOKEN) {
      const auth = request.headers.get('Authorization')

      if (auth !== `Bearer ${METRICS_TOKEN}`) {
        set.status = 401

        return 'Unauthorized'
      }
    }

    set.headers['Content-Type'] = 'text/plain; version=0.0.4; charset=utf-8'

    return renderPrometheusMetrics()
  })

const SHUTDOWN_DRAIN_TIMEOUT_MS = 15_000

let stopScheduler: (() => Promise<void>) | undefined
let isShuttingDown = false

async function startServer() {
  await databaseReady

  if (isShuttingDown)
    return

  const recover = () => {
    if (!isShuttingDown)
      void recoverImports().catch(err => logger.error({ err }, 'Manga import recovery failed'))
  }
  recover()
  setInterval(recover, 60_000).unref()
  createServer(app)
  stopScheduler = initScheduler()
}

async function shutdown(signal: NodeJS.Signals) {
  if (isShuttingDown)
    return

  isShuttingDown = true
  logger.info({ signal }, 'Stopping Insight Book')

  const drained = await Promise.race([
    Promise.allSettled([databaseReady, stopServer(), stopScheduler?.()]).then(() => true),
    Bun.sleep(SHUTDOWN_DRAIN_TIMEOUT_MS).then(() => false),
  ])

  if (!drained)
    logger.warn('Shutdown timed out waiting for active work')

  terminatePool()
  await flushAiMetrics()
  const databasesClosed = await closeDatabases()

  if (databasesClosed)
    logger.info('Database connections closed')

  await flushServerTelemetry()
  process.exit(drained && databasesClosed ? 0 : 1)
}

if (import.meta.main) {
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  startServer().catch((error) => {
    logger.error(error, 'Failed to start server')
    captureServerException(error)
    process.exit(1)
  })
}
