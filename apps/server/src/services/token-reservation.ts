import { and, eq, gt, sql } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { tokenReservations as reservations, users } from '../db/schema'
import { AppError } from '../utils/errors'
import { writeUsageWithRetry } from './token.service'
import { userEventService } from './user-event.service'

export interface TokenReservation extends AsyncDisposable {
  id: string
  userId: number
  periodStart: string
  amount: number
  outputLimit: number
  settled: boolean
}

/**
 * One INSERT ... SELECT admits the call and locks its budget across processes.
 * Expiry covers a crashed worker and exceeds all upstream request deadlines.
 */
export async function reserveTokens(userId: number, input: number, output = 0): Promise<TokenReservation> {
  const minimum = Math.ceil(input) + (output > 0 ? 1 : 0)
  const requested = Math.ceil(input) + Math.ceil(output)

  if (input < 0 || output < 0 || !Number.isSafeInteger(requested) || !requested)
    throw new RangeError('Invalid token budget')

  const id = crypto.randomUUID()
  const now = Date.now()
  const period = db.select({ start: users.periodStart }).from(users).where(eq(users.id, userId))
  const pending = db.select({ total: sql<number>`coalesce(sum(${reservations.amount}), 0)` })
    .from(reservations)
    .where(and(eq(reservations.userId, userId), eq(reservations.periodStart, period), gt(reservations.expiresAt, now)))
  const available = sql<number>`coalesce(${users.tokenLimit} - ${users.usedTokens} - (${pending}), ${requested})`
  const admission = db.select({
    id: sql<string>`${id}`.as('reservationId'),
    userId: users.id,
    periodStart: users.periodStart,
    amount: sql<number>`min(${requested}, ${available})`.as('amount'),
    expiresAt: sql<number>`${now + 15 * 60_000}`.as('expiresAt'),
  }).from(users).where(and(eq(users.id, userId), sql`${available} >= ${minimum}`))
  const [row] = await writeUsageWithRetry(() => db.insert(reservations).select(admission).returning())

  if (!row) {
    void userEventService.recordServerEvent(userId, 'limit_reached', { limitType: 'tokens' })
    throw new AppError(403, ERROR_CODES.LIMITS.TOKEN_LIMIT_EXCEEDED, 'AI token limit exceeded')
  }

  return {
    ...row,
    outputLimit: row.amount - Math.ceil(input),
    settled: false,
    async [Symbol.asyncDispose](this: TokenReservation) {
      if (!this.settled) {
        await writeUsageWithRetry(() => db.delete(reservations).where(eq(reservations.id, id)))
        this.settled = true
      }
    },
  }
}
