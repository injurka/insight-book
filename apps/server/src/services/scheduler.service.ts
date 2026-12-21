import { and, desc, eq, lte, sql } from 'drizzle-orm'
import { LLM_LOGS_RETENTION_DAYS } from '../config'
import { db } from '../db'
import * as schema from '../db/schema'
import { logger } from '../utils/logger'
import { executeDump } from './dump.service'
import { pruneImportDiagnostics } from './import-diagnostics'
import { sendDailyMotivations } from './push.service'
import { S3_RETENTION_MS } from './s3-diagnostics'
import { userEventService } from './user-event.service'

const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/

export function parseSqliteUtcTimestamp(value: string): number {
  const normalized = SQLITE_UTC_DATETIME_RE.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value

  return Date.parse(normalized)
}

export function isDumpDue(lastCreatedAt: string | undefined, now = new Date()): boolean {
  const midnight = new Date(now)
  midnight.setHours(
    0,
    0,
    0,
    0,
  )
  const lastStart = lastCreatedAt ? parseSqliteUtcTimestamp(lastCreatedAt) : Number.NaN

  return Number.isNaN(lastStart) || lastStart < midnight.getTime()
}

let isDumping = false

async function checkAndRunDump() {
  if (isDumping)
    return

  isDumping = true

  try {
    const lastDump = await db.query.dumpLogs.findFirst({
      where: eq(schema.dumpLogs.status, 'success'),
      orderBy: [desc(schema.dumpLogs.createdAt)],
    })

    if (isDumpDue(lastDump?.createdAt))
      await executeDump()
  }
  finally {
    isDumping = false
  }
}

let isResettingLimits = false

export async function checkAndResetLimits() {
  if (isResettingLimits)
    return

  isResettingLimits = true

  try {
    await db.delete(schema.tokenReservations).where(lte(schema.tokenReservations.expiresAt, Date.now()))
    const usersToReset = await db.query.users.findMany({
      where: sql`datetime(${schema.users.periodStart}, '+1 day') <= datetime('now')`,
    })

    for (const user of usersToReset) {
      await db.transaction(async (tx) => {
        // Re-read inside the same write transaction. Another instance may
        // have reset this user, or a request may have settled since the scan.
        const current = await tx.select({ usedTokens: schema.users.usedTokens })
          .from(schema.users)
          .where(and(eq(schema.users.id, user.id), eq(schema.users.periodStart, user.periodStart)))
          .get()

        if (!current)
          return

        const periodEnd = new Date().toISOString()
        const [{ count: usedBooks }] = await tx.select({ count: sql<number>`count(*)` })
          .from(schema.books)
          .where(sql`${schema.books.userId} = ${user.id} AND julianday(${schema.books.createdAt}) >= julianday(${user.periodStart}) AND julianday(${schema.books.createdAt}) < julianday(${periodEnd})`)

        await tx.insert(schema.limitHistory).values({
          userId: user.id,
          periodStart: user.periodStart,
          periodEnd,
          usedTokens: current.usedTokens,
          usedBooks,
        })
        await tx.update(schema.users).set({ periodStart: periodEnd, usedTokens: 0 }).where(eq(schema.users.id, user.id))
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
    schedule('Резервная копия', '0 3 * * *', checkAndRunDump)
  }

  schedule('Очистка событий S3', '40 4 * * *', async () => {
    await db.delete(schema.s3Events).where(lte(schema.s3Events.created, Date.now() - S3_RETENTION_MS))
  })
  schedule('Очистка журнала импорта', '45 4 * * *', pruneImportDiagnostics)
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
