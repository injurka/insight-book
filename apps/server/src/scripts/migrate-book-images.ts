import { eq, like, sql } from 'drizzle-orm'
import { db } from '../db'
import * as schema from '../db/schema'
import {
  extractDataUriImagesFromPages,
  getBookAssetFolder,
  rewriteBookAssetPlaceholders,
} from '../services/book-parsers/book-asset.utils'
import { logger } from '../utils/logger'

const isDryRun = process.argv.includes('--dry-run')

async function main() {
  logger.info(`🖼️  Starting book_pages embedded image extraction (${isDryRun ? 'DRY RUN' : 'LIVE'})...`)

  const affectedBooks = await db
    .selectDistinct({
      bookId: schema.bookPages.bookId,
    })
    .from(schema.bookPages)
    .where(like(schema.bookPages.content, '%data:image/%'))

  if (affectedBooks.length === 0) {
    logger.info('✅ No book pages contain embedded base64 images. Nothing to migrate.')

    return
  }

  logger.info(`📚 Found ${affectedBooks.length} book(s) with embedded base64 images.`)

  let totalPagesUpdated = 0
  let totalImagesExtracted = 0
  let totalBytesSaved = 0

  for (const { bookId } of affectedBooks) {
    const book = await db.query.books.findFirst({
      where: eq(schema.books.id, bookId),
      columns: { id: true, title: true, filePath: true },
    })

    if (!book)
      continue

    const folderName = getBookAssetFolder(book)
    const imageCache = new Map<string, string>()

    const pagesWithImages = await db
      .select({
        id: schema.bookPages.id,
        pageNum: schema.bookPages.pageNum,
        content: schema.bookPages.content,
      })
      .from(schema.bookPages)
      .where(sql`${schema.bookPages.bookId} = ${bookId} AND ${schema.bookPages.content} LIKE '%data:image/%'`)

    if (pagesWithImages.length === 0)
      continue

    if (isDryRun) {
      const approxBytes = pagesWithImages.reduce((acc, p) => acc + Buffer.byteLength(p.content, 'utf8'), 0)
      logger.info(`   [DRY RUN] Book #${bookId} ("${book.title}"): ${pagesWithImages.length} page(s), ${(approxBytes / (1024 * 1024)).toFixed(2)} MB`)
      continue
    }

    const pageUpdates: { id: number, content: string }[] = []
    let bookImagesExtracted = 0

    for (const page of pagesWithImages) {
      const beforeBytes = Buffer.byteLength(page.content, 'utf8')
      const { pages: extractedPages, extractedCount } = await extractDataUriImagesFromPages([page.content], folderName, imageCache)

      if (extractedCount === 0)
        continue

      const [resolvedContent] = rewriteBookAssetPlaceholders(extractedPages, bookId)
      const afterBytes = Buffer.byteLength(resolvedContent, 'utf8')

      pageUpdates.push({ id: page.id, content: resolvedContent })
      bookImagesExtracted += extractedCount
      totalBytesSaved += Math.max(0, beforeBytes - afterBytes)
    }

    const bookPagesUpdated = pageUpdates.length

    if (bookPagesUpdated > 0) {
      await db.transaction(async (tx) => {
        for (const page of pageUpdates) {
          await tx.update(schema.bookPages)
            .set({ content: page.content })
            .where(eq(schema.bookPages.id, page.id))
        }

        await tx.delete(schema.nlpCache).where(eq(schema.nlpCache.bookId, bookId))
      })
      totalPagesUpdated += bookPagesUpdated
      totalImagesExtracted += bookImagesExtracted
      logger.info(`   ✅ Book #${bookId} ("${book.title}"): updated ${bookPagesUpdated} page(s), extracted ${bookImagesExtracted} image(s) into books/${folderName}/images/`)
    }
  }

  if (!isDryRun) {
    logger.info(`🎉 Migration complete: ${totalPagesUpdated} page(s) updated, ${totalImagesExtracted} image(s) extracted, ~${(totalBytesSaved / (1024 * 1024)).toFixed(2)} MB removed from book_pages.`)
    logger.info('💡 Run `VACUUM;` on the SQLite database (during maintenance) to reclaim disk space.')
  }
}

main().catch((err) => {
  logger.error(err, '❌ Book image migration failed:')
  process.exit(1)
})
