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

interface Job { name: string, schedule: string, state: string, updated: string | null }
export const scheduledJobs: Job[] = []

export function initScheduler() {
  logger.info('🕒 Initializing background scheduler with Bun.cron...')

  const jobs: Bun.CronJob[] = []
  const timers: ReturnType<typeof setTimeout>[] = []
  const running = new Set<Promise<void>>()

  function schedule(
    name: string,
    pattern: string,
    task: () => Promise<unknown>,
    delay?: number,
  ) {
    const job: Job = { name, schedule: pattern, state: 'Ожидание', updated: null }
    scheduledJobs.push(job)
    function run() {
      if (job.state === 'Выполняется')
        return

      job.state = 'Выполняется'
      const execution = task().then(() => {
        job.state = 'Успешно'
      }).catch((error) => {
        logger.error(error, `Scheduler: ${name}`)
        job.state = 'Ошибка'
      }).finally(() => {
        job.updated = new Date().toISOString()
        running.delete(execution)
      })
      running.add(execution)

      return execution
    }
    jobs.push(Bun.cron(pattern, run))

    if (delay !== undefined)
      timers.push(setTimeout(run, delay))
  }
  scheduledJobs.length = 0

  if (process.env.ENABLE_AUTO_DUMP === 'true') {
    schedule(
      'Резервная копия',
      '0 3 * * *',
      checkAndRunDump,
      5000,
    )
  }

  schedule('Сброс лимитов', '*/15 * * * *', checkAndResetLimits)
  schedule('Уведомления', '*/15 * * * *', () => sendDailyMotivations())
  schedule(
    'Очистка событий',
    '0 4 * * *',
    () => userEventService.cleanupExpiredEvents(),
    10000,
  )
  schedule(
    'Очистка логов AI',
    '30 4 * * *',
    () => cleanupExpiredLlmLogs(),
    15000,
  )

  return async () => {
    timers.forEach(timer => clearTimeout(timer))
    jobs.forEach(job => job.stop())
    await Promise.allSettled(running)
  }
}
