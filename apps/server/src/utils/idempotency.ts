import type { DatabaseExecutor } from '../db'
import { and, eq, lt } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { idempotencyKeys } from '../db/schema'
import { AppError } from './errors'

const IDEMPOTENCY_KEY_PATTERN = /^[\w.:-]{8,128}$/
const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PRUNE_INTERVAL_MS = 10 * 60 * 1000

const inFlight = new Map<string, Promise<unknown>>()
let lastPrunedAt = 0

function maybePruneExpiredKeys(): void {
  const now = Date.now()

  if (now - lastPrunedAt < PRUNE_INTERVAL_MS)
    return

  lastPrunedAt = now
  const cutoff = new Date(now - IDEMPOTENCY_TTL_MS).toISOString().replace('T', ' ').slice(0, 19)
  void db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, cutoff)).catch(() => {})
}

export function extractIdempotencyKey(request: Request): string | null {
  const raw = request.headers.get('Idempotency-Key') ?? request.headers.get('idempotency-key')

  if (!raw)
    return null

  const trimmed = raw.trim()

  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Invalid Idempotency-Key header')
  }

  return trimmed
}

export interface IdempotencyContext {
  userId: number
  request: Request
  method: string
  path: string
}

async function loadCachedResponse<T>(
  database: DatabaseExecutor,
  userId: number,
  key: string,
  method: string,
  path: string,
): Promise<{ hit: true, value: T } | { hit: false }> {
  const [existing] = await database
    .select({ responseJson: idempotencyKeys.responseJson })
    .from(idempotencyKeys)
    .where(and(
      eq(idempotencyKeys.userId, userId),
      eq(idempotencyKeys.key, key),
      eq(idempotencyKeys.method, method),
      eq(idempotencyKeys.path, path),
    ))
    .limit(1)

  if (!existing)
    return { hit: false }

  return { hit: true, value: JSON.parse(existing.responseJson) as T }
}

export async function withIdempotency<T>(ctx: IdempotencyContext, execute: (database: DatabaseExecutor) => Promise<T>): Promise<T> {
  const key = extractIdempotencyKey(ctx.request)

  if (!key)
    return execute(db)

  const method = ctx.method.toUpperCase()
  const flightKey = `${ctx.userId}:${method}:${ctx.path}:${key}`
  const existingFlight = inFlight.get(flightKey) as Promise<T> | undefined

  if (existingFlight)
    return existingFlight

  const task = db.transaction(async (tx): Promise<T> => {
    // libSQL starts a write transaction, serializing the lookup and mutation across processes.
    const cached = await loadCachedResponse<T>(
      tx,
      ctx.userId,
      key,
      method,
      ctx.path,
    )

    if (cached.hit)
      return cached.value

    const result = await execute(tx)

    await tx.insert(idempotencyKeys)
      .values({
        userId: ctx.userId,
        key,
        method,
        path: ctx.path,
        responseJson: JSON.stringify(result),
      })

    return result
  })

  inFlight.set(flightKey, task)

  try {
    const result = await task
    maybePruneExpiredKeys()

    return result
  }
  finally {
    inFlight.delete(flightKey)
  }
}

/**
 * Keep storage I/O outside the write transaction. Only the metadata commit
 * and its replay marker need to be atomic, including for older clients.
 */
export function commitOnce<T>(ctx: IdempotencyContext, execute: (database: DatabaseExecutor) => Promise<T>) {
  return extractIdempotencyKey(ctx.request) ? withIdempotency(ctx, execute) : db.transaction(execute)
}
