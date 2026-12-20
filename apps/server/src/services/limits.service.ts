import { eq, sql } from 'drizzle-orm'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import * as schema from '../db/schema'
import { AppError } from '../utils/errors'
import { userEventService } from './user-event.service'

export async function checkTokenLimit(userId: number, neededTokens: number = 1): Promise<void> {
  const user = await db.query.users.findFirst({
    where: eq(schema.users.id, userId),
    columns: { usedTokens: true, tokenLimit: true },
  })

  // Early rejection only. Provider calls reserve their full budget atomically.
  if (user && user.tokenLimit !== null && (user.usedTokens + neededTokens) > user.tokenLimit) {
    void userEventService.recordServerEvent(userId, 'limit_reached', { limitType: 'tokens' })
    throw new AppError(403, ERROR_CODES.LIMITS.TOKEN_LIMIT_EXCEEDED, 'AI token limit exceeded')
  }
}

export async function checkBookLimit(userId: number): Promise<void> {
  const user = await db.query.users.findFirst({
    where: eq(schema.users.id, userId),
    columns: { bookLimit: true, periodStart: true },
  })

  if (user && user.bookLimit !== null) {
    const [{ count }] = await db.select({ count: sql<number>`count(*)` })
      .from(schema.books)
      .where(sql`${schema.books.userId} = ${userId} AND julianday(${schema.books.createdAt}) >= julianday(${user.periodStart})`)

    if (count >= user.bookLimit) {
      void userEventService.recordServerEvent(userId, 'limit_reached', { limitType: 'books' })
      throw new AppError(
        403,
        ERROR_CODES.LIMITS.BOOK_LIMIT_EXCEEDED,
        'Book limit exceeded',
        { maxBooks: user.bookLimit },
      )
    }
  }
}
