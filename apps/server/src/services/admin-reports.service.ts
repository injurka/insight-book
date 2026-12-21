import type { SystemReportSchema } from '@injurka/insight-book-contracts'
import type { z } from 'zod'
import { and, count, desc, eq, getTableColumns, gte, lt, sql } from 'drizzle-orm'
import { APP_VERSION, UPLOAD_STORAGE } from '../config'
import { USER_EVENTS_RETENTION_DAYS } from '../constants/product-events'
import { db } from '../db'
import { aiMetrics, books, llmCache, nlpCache, s3Events, tokenUsage, ttsCache, userEvents, users } from '../db/schema'
import { getAiConfig } from '../utils/ai-config'
import { computeAiReport, summarizeProviders } from './admin-ai-report'
import { computeRetention } from './admin-retention'
import { providerName } from './ai-metrics'
import { S3_RETENTION_MS } from './s3-diagnostics'
import { scheduledJobs } from './scheduler.service'
import { storageService } from './storage.service'
import { shiftDateStr } from './user-engagement'

const todayUtc = () => new Date().toISOString().slice(0, 10)

export async function aiReport(days: number, activity: Set<string>[]) {
  const today = todayUtc()
  const since = shiftDateStr(today, 1 - days)
  const month = `${today.slice(0, 7)}-01`
  const [usage, samples] = await Promise.all([
    db.select({ ...getTableColumns(tokenUsage), username: users.username }).from(tokenUsage).innerJoin(users, eq(users.id, tokenUsage.userId)).where(gte(tokenUsage.date, since < month ? since : month)),
    db.select().from(aiMetrics).where(gte(aiMetrics.date, since)),
  ])

  return computeAiReport(
    today,
    days,
    usage,
    samples,
    getAiConfig().pricing,
    activity,
  )
}

export async function retentionReport() {
  const today = todayUtc()
  const since = shiftDateStr(today, 1 - USER_EVENTS_RETENTION_DAYS)
  const registered = and(gte(users.createdAt, since), lt(users.createdAt, today))
  const [registrations, events] = await Promise.all([
    db.select({ id: users.id, createdAt: sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ',${users.createdAt})` }).from(users).where(registered),
    db.select({ userId: userEvents.userId, event: userEvents.event, createdAt: userEvents.createdAt })
      .from(userEvents)
      .innerJoin(users, eq(users.id, userEvents.userId))
      .where(and(registered, gte(userEvents.createdAt, since), lt(userEvents.createdAt, today)))
      .orderBy(userEvents.createdAt, userEvents.id),
  ])

  return computeRetention(
    registrations,
    events,
    since,
    today,
  )
}

export async function attention() {
  const [rows, [newUsers]] = await Promise.all([
    db.select({
      id: users.id,
      username: users.username,
      tokenLimit: users.tokenLimit,
      bookLimit: users.bookLimit,
      tokens: users.usedTokens,
      books: count(books.id),
    })
      .from(users)
      .leftJoin(books, and(eq(books.userId, users.id), sql`julianday(${books.createdAt})>=julianday(${users.periodStart})`))
      .groupBy(users.id)
      .having(sql`(${users.usedTokens}>0 AND ${users.usedTokens}>=${users.tokenLimit}) OR (count(${books.id})>0 AND count(${books.id})>=${users.bookLimit})`),
    db.select({ value: count() }).from(users).where(gte(users.createdAt, todayUtc())),
  ])

  return { registrations: newUsers.value, limits: rows, limitCount: rows.length }
}

let storageSnapshot: { at: number, value: Promise<number | null> } | undefined
function storageSize() {
  if (!storageSnapshot || Date.now() - storageSnapshot.at > 300000) {
    storageSnapshot = { at: Date.now(), value: storageService.sizeBytes().catch(() => null) }
  }

  return storageSnapshot.value
}

function sentryLink() {
  const value = process.env.ADMIN_SENTRY_ISSUES_URL

  if (!value || !URL.canParse(value))
    return null

  const url = new URL(value)

  return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null
}

export async function systemReport(): Promise<z.infer<typeof SystemReportSchema>> {
  const [size, storageBytes, samples, caches, events] = await Promise.all([
    db.get<{ bytes: number }>(sql`select page_count*page_size as bytes from pragma_page_count(),pragma_page_size()`).catch(() => null),
    Promise.race([storageSize(), Bun.sleep(2000).then(() => null)]),
    db.select().from(aiMetrics).where(gte(aiMetrics.date, shiftDateStr(todayUtc(), -6))),
    Promise.all([llmCache, ttsCache, nlpCache].map(async (table, i) => {
      const [row] = await db.select({ value: count() }).from(table)

      return { name: ['Разборы AI', 'Озвучка', 'NLP'][i], count: row.value }
    })),
    db.select().from(s3Events).where(gte(s3Events.created, Date.now() - S3_RETENTION_MS)).orderBy(desc(s3Events.created), desc(s3Events.id)).limit(25),
  ])
  const config = getAiConfig()
  const providers = summarizeProviders(samples.filter(row => row.provider !== 'custom'))

  for (const kind of ['llm', 'tts', 'stt', 'ocr'] as const) {
    const channel = config[kind]
    const name = providerName(channel, 'llm')

    if (!providers.some(p => p.kind === kind && p.name === name && p.model === channel.model)) {
      providers.push({
        name,
        kind,
        model: channel.model,
        calls: 0,
        errors: 0,
        latencyMs: 0,
        lastOk: null,
        lastError: null,
      })
    }
  }

  return {
    server: APP_VERSION ?? 'dev',
    client: process.env.CLIENT_VERSION || 'не указана',
    storage: UPLOAD_STORAGE,
    dbBytes: size?.bytes ?? null,
    storageBytes,
    s3Events: events,
    sentry: sentryLink(),
    caches,
    providers,
    jobs: scheduledJobs,
  }
}
