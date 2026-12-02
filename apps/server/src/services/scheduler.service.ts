import { desc, eq, sql } from 'drizzle-orm'
import { LLM_LOGS_RETENTION_DAYS } from '../config'
import { db } from '../db'
import * as schema from '../db/schema'
import { logger } from '../utils/logger'
import { executeDump } from './dump.service'
import { sendDailyMotivations } from './push.service'
import { userEventService } from './user-event.service'

const ONE_DAY_MS = 24 * 60 * 60 * 1000
const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

export function parseSqliteUtcTimestamp(value: string): number {
  const normalized = SQLITE_UTC_DATETIME_RE.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value

  return Date.parse(normalized)
}

let isDumping = false

async function checkAndRunDump() {
  if (isDumping)
    return

  try {
    const lastDump = await db.query.dumpLogs.findFirst({
      where: eq(schema.dumpLogs.status, 'success'),
      orderBy: [desc(schema.dumpLogs.createdAt)],
    })

    const now = Date.now()
    const lastDumpTime = lastDump ? parseSqliteUtcTimestamp(lastDump.createdAt) : Number.NaN

    if (!lastDump || Number.isNaN(lastDumpTime) || (now - lastDumpTime > ONE_DAY_MS)) {
      isDumping = true
      await executeDump()
    }
  }
  catch (error) {
    logger.error(error, '❌ Error during scheduled dump:')
  }
  finally {
    isDumping = false
  }
}

let isResettingLimits = false

async function checkAndResetLimits() {
  if (isResettingLimits)
    return

  isResettingLimits = true

  try {
    const usersToReset = await db.query.users.findMany({
      where: sql`datetime(${schema.users.periodStart}, '+1 day') <= datetime('now')`,
    })

    for (const user of usersToReset) {
      await db.transaction(async (tx) => {
        const [{ count: usedBooks }] = await tx.select({ count: sql<number>`count(*)` })
          .from(schema.books)
          .where(sql`${schema.books.userId} = ${user.id} AND datetime(${schema.books.createdAt}) >= datetime(${user.periodStart})`)

        const [{ totalTokens }] = await tx.select({
          totalTokens: sql<number>`COALESCE(SUM(${schema.tokenUsage.inputTokens} + ${schema.tokenUsage.outputTokens}), 0)`.mapWith(Number),
        })
          .from(schema.tokenUsage)
          .where(sql`${schema.tokenUsage.userId} = ${user.id} AND date(${schema.tokenUsage.date}) >= date(${user.periodStart})`)

        await tx.insert(schema.limitHistory).values({
          userId: user.id,
          periodStart: user.periodStart,
          periodEnd: sql`(datetime('now'))`,
          usedTokens: totalTokens,
          usedBooks,
        })

        await tx.update(schema.users).set({
          periodStart: sql`(datetime('now'))`,
          usedTokens: 0,
        }).where(eq(schema.users.id, user.id))
      })

      logger.info({ userId: user.id, username: user.username }, '✅ Reset daily limits for user')
    }
  }
  catch (error) {
    logger.error(error, '❌ Error during limits reset:')
  }
  finally {
    isResettingLimits = false
  }
}

export async function cleanupExpiredLlmLogs(retentionDays = LLM_LOGS_RETENTION_DAYS): Promise<void> {
  const days = Math.max(1, Math.floor(retentionDays))
  const modifier = `-${days} days`

  const result = await db.delete(schema.llmLogs)
    .where(sql`datetime(${schema.llmLogs.createdAt}) < datetime('now', ${modifier})`)

  const deleted = Number(result.rowsAffected ?? 0)

  if (deleted > 0) {
    logger.info({ deleted, retentionDays: days }, '🧹 Cleaned up expired llm_logs rows')
  }
}

export function initScheduler() {
  logger.info('🕒 Initializing background scheduler with Bun.cron...')

  const jobs: Bun.CronJob[] = []
  const timers: ReturnType<typeof setTimeout>[] = []
  const running = new Set<Promise<void>>()

  function run(task: () => Promise<void>): Promise<void> {
    const execution = task().finally(() => running.delete(execution))
    running.add(execution)

    return execution
  }

  function schedule(pattern: string, task: () => Promise<void>, delay?: number): void {
    jobs.push(Bun.cron(pattern, () => run(task)))

    if (delay !== undefined)
      timers.push(setTimeout(() => void run(task), delay))
  }

  if (process.env.ENABLE_AUTO_DUMP === 'true')
    schedule('0 3 * * *', checkAndRunDump, 5000)

  schedule('*/15 * * * *', checkAndResetLimits)
  schedule('*/15 * * * *', async () => {
    try {
      await sendDailyMotivations()
    }
    catch (err) {
      logger.error(err)
    }
  })

  schedule('0 4 * * *', async () => {
    try {
      await userEventService.cleanupExpiredEvents()
    }
    catch (err) {
      logger.error(err, '❌ Error during user_events cleanup:')
    }
  }, 10_000)

  schedule('30 4 * * *', async () => {
    try {
      await cleanupExpiredLlmLogs()
    }
    catch (err) {
      logger.error(err, '❌ Error during llm_logs cleanup:')
    }
  }, 15_000)

  return async () => {
    timers.forEach(timer => clearTimeout(timer))
    jobs.forEach(job => job.stop())
    await Promise.allSettled(running)
  }
}
