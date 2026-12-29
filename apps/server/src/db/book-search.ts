import type { DatabaseExecutor } from './index'
import { normalizeBookSearch } from '@injurka/insight-book-language-utils'
import { and, eq, gt, isNull, or } from 'drizzle-orm'
import { books } from './schema'

export function bookSearchFields(data: { title?: string, author?: string | null }) {
  return {
    ...(data.title !== undefined && { searchTitle: normalizeBookSearch(data.title) }),
    ...(data.author !== undefined && { searchAuthor: normalizeBookSearch(data.author) }),
  }
}

/** SQLite lower() is ASCII-only. Reuse the JS normalizer in resumable batches. */
export async function backfillBookSearch(db: DatabaseExecutor) {
  let after = 0

  while (true) {
    const rows = await db.select({ id: books.id, title: books.title, author: books.author })
      .from(books)
      .where(and(gt(books.id, after), or(isNull(books.searchTitle), isNull(books.searchAuthor))))
      .orderBy(books.id)
      .limit(250)

    if (!rows.length)
      return

    await db.transaction(async (tx) => {
      for (const row of rows) {
        await tx.update(books).set(bookSearchFields(row)).where(and(eq(books.id, row.id), or(isNull(books.searchTitle), isNull(books.searchAuthor))))
      }
    })
    after = rows[rows.length - 1]!.id
  }
}
