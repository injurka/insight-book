import type { TocItem } from '../../types'
import type { IdempotencyContext } from '../../utils/idempotency'
import { unlink } from 'node:fs/promises'
import path from 'node:path'
import { isBookPublished } from '@injurka/insight-book-contracts'
import AdmZip from 'adm-zip'
import * as cheerio from 'cheerio'
import { and, eq } from 'drizzle-orm'
import { createExtractorFromData } from 'node-unrar-js'
import sharp from 'sharp'
import { normalizeLanguageCode } from '~/utils/helpers'
import { ERROR_CODES } from '../../constants/error-codes'
import { db } from '../../db'
import { bookSearchFields } from '../../db/book-search'
import * as schema from '../../db/schema'
import { AppError } from '../../utils/errors'
import { commitOnce } from '../../utils/idempotency'
import { logger } from '../../utils/logger'
import { currentImport, uploadImportAsset } from '../import-diagnostics'
import { storageService } from '../storage.service'
import { parseBookContent, unreadableBook } from './book-parser.utils'
import { hasChineseChapters } from './manga-language'
import { uploadPages } from './page-uploads'

export interface ArchiveEntry {
  name: string
  getData: () => Buffer
}

const MAX_ARCHIVE_ENTRIES = 2000
const MAX_ARCHIVE_ENTRY_BYTES = 30 * 1024 * 1024 // 30 MB
const MAX_ARCHIVE_TOTAL_BYTES = 500 * 1024 * 1024 // 500 MB

async function extractRar(filePath: string) {
  const arrayBuffer = await Bun.file(filePath).arrayBuffer()
  const extractor = await createExtractorFromData({ data: arrayBuffer })
  const extracted = extractor.extract()
  const entries: ArchiveEntry[] = []
  let totalBytes = 0

  for (const file of extracted.files) {
    if (!file.fileHeader.flags.directory && file.extraction) {
      if (entries.length >= MAX_ARCHIVE_ENTRIES) {
        throw unreadableBook(`Archive exceeds maximum entry count (${MAX_ARCHIVE_ENTRIES})`)
      }

      if (file.extraction.byteLength > MAX_ARCHIVE_ENTRY_BYTES) {
        throw unreadableBook('Archive contains an excessively large file')
      }

      totalBytes += file.extraction.byteLength

      if (totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
        throw unreadableBook('Archive uncompressed size exceeds maximum limit')
      }

      const fileData = Buffer.from(file.extraction)
      entries.push({
        name: file.fileHeader.name,
        getData: () => fileData,
      })
    }
  }

  return entries
}

export async function extractArchiveEntries(filePath: string, filename: string): Promise<ArchiveEntry[]> {
  const bytes = await Bun.file(filePath).slice(0, 4).bytes()
  const isRarMagic = bytes.length >= 4
    && bytes[0] === 0x52
    && bytes[1] === 0x61
    && bytes[2] === 0x72
    && bytes[3] === 0x21
  const isRarExt = /\.(?:cbr|rar)$/i.test(filename) || /\.(?:cbr|rar)$/i.test(filePath)

  if (isRarMagic || isRarExt) {
    return await extractRar(filePath)
  }

  const zip = new AdmZip(filePath)
  const rawEntries = zip.getEntries().filter(entry => !entry.isDirectory)

  if (rawEntries.length > MAX_ARCHIVE_ENTRIES) {
    throw unreadableBook(`Archive exceeds maximum entry count (${MAX_ARCHIVE_ENTRIES})`)
  }

  let declaredTotal = 0

  for (const entry of rawEntries) {
    if (entry.header.size > MAX_ARCHIVE_ENTRY_BYTES) {
      throw unreadableBook('Archive contains an excessively large file')
    }

    declaredTotal += entry.header.size

    if (declaredTotal > MAX_ARCHIVE_TOTAL_BYTES) {
      throw unreadableBook('Archive uncompressed size exceeds maximum limit')
    }
  }

  let extractedTotal = 0

  return rawEntries.map(entry => ({
    name: entry.entryName,
    getData: () => {
      const data = entry.getData()

      if (data.byteLength > MAX_ARCHIVE_ENTRY_BYTES) {
        throw unreadableBook('Archive entry exceeds uncompressed size limit')
      }

      extractedTotal += data.byteLength

      if (extractedTotal > MAX_ARCHIVE_TOTAL_BYTES) {
        throw unreadableBook('Archive uncompressed size exceeds maximum limit')
      }

      return data
    },
  }))
}

export async function processCbz(
  filePath: string,
  filename: string,
  userId: number,
  report?: (saved: number, total: number) => void,
  importId?: string,
): Promise<number> {
  const mangaDir = filePath.replace(/\.(cbz|cbr|zip|rar)$/i, '')
  const storageFolder = `books/${path.basename(mangaDir)}`
  let coverKey: string | undefined

  const trace = currentImport()

  try {
    const archiveEntries = await parseBookContent(() => extractArchiveEntries(filePath, filename))

    const imageEntries = archiveEntries
    // eslint-disable-next-line regexp/no-unused-capturing-group
      .filter(entry => /\.(jpg|jpeg|png|webp|avif)$/i.test(entry.name))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

    if (imageEntries.length === 0) {
      throw new AppError(400, ERROR_CODES.BOOK.MANGA_NO_IMAGES, 'Archive contains no images')
    }

    const toc: TocItem[] = []
    let xmlTitle = ''
    let author: string | null = null
    let language = 'ja'
    const xmlEntry = archiveEntries.find(e => e.name.toLowerCase().endsWith('comicinfo.xml'))

    if (xmlEntry) {
      try {
        const xmlString = xmlEntry.getData().toString('utf-8')
        const $ = cheerio.load(xmlString, { xmlMode: true })
        const tocList: TocItem[] = []

        xmlTitle = $('Title').first().text().trim()
        author = $('Writer').first().text().trim() || null
        const declaredLanguage = normalizeLanguageCode($('LanguageISO').first().text().trim())

        $('Page').each((_, el) => {
          const bookmark = $(el).attr('Bookmark')
          const image = $(el).attr('Image')
          const imageIdx = image?.trim() ? Number(image) : -1

          if (bookmark && Number.isInteger(imageIdx) && imageIdx >= 0 && imageIdx < imageEntries.length) {
            tocList.push({
              id: `chap-${tocList.length}`,
              href: '',
              title: bookmark,
              order: tocList.length,
              level: 1,
              pageNum: imageIdx + 1,
            })
          }
        })

        language = declaredLanguage || (hasChineseChapters(tocList.map(item => item.title)) ? 'zh' : 'ja')
        toc.push(...tocList)
      }
      catch (e) {
        logger.warn(e, '[Manga Service] Failed to parse ComicInfo.xml:')
      }
    }

    const chapters = new Map(toc.map(item => [item.pageNum, item]))
    let chapter: TocItem | undefined
    const coverEntry = imageEntries[0]
    await trace?.enter('cover', { total: imageEntries.length })
    const coverBuffer = coverEntry.getData()
    const job = importId ? await db.query.mangaImports.findFirst({ where: eq(schema.mangaImports.id, importId) }) : undefined

    if (importId && (!job || job.state !== 'running' || job.userId !== userId))
      throw new Error('Inactive manga import')

    const checkpoint = job?.pages ?? []
    const saved = checkpoint.length
    report?.(saved, imageEntries.length)
    const coverMetadata = await readImageMetadata(coverBuffer)
    const coverExt = `.${coverMetadata.format}`
    coverKey = job?.cover ?? `covers/${crypto.randomUUID()}${coverExt}`

    if (job)
      await db.update(schema.mangaImports).set({ total: imageEntries.length, cover: coverKey }).where(eq(schema.mangaImports.id, job.id))

    await uploadImportAsset(coverKey, coverBuffer, imageMime(coverExt))
    await trace?.enter('pages', { saved })
    const coverUrl = `/api/uploads/${coverKey}`

    const title = xmlTitle || filename.replace(/\.(cbz|cbr|zip|rar)$/i, '')

    // Perform image decoding and storage I/O outside the SQLite write transaction
    // so large manga archives never hold a database write lock while uploading.
    const pages = await uploadPages(
      imageEntries.length,
      checkpoint,
      async (pageNum) => {
        const decodeStart = performance.now()
        const buffer = pageNum === 1 ? coverBuffer : imageEntries[pageNum - 1].getData()
        const dimensions = pageNum === 1 ? coverMetadata : await readImageMetadata(buffer)
        const ext = `.${dimensions.format}`
        const key = `${storageFolder}/page_${pageNum}${ext}`
        trace?.decoded(performance.now() - decodeStart)
        const imageUrl = await uploadImportAsset(
          key,
          buffer,
          imageMime(ext),
          pageNum,
        )

        return {
          imageBytes: buffer.byteLength,
          pageNum,
          imageUrl,
          imageWidth: dimensions.width,
          imageHeight: dimensions.height,
        }
      },
      count => report?.(count, imageEntries.length),
      async (completed) => {
        if (job) {
          const [updated] = await db.update(schema.mangaImports)
            .set({ pages: completed, updated: Date.now() })
            .where(and(eq(schema.mangaImports.id, job.id), eq(schema.mangaImports.state, 'running'), eq(schema.mangaImports.attempts, job.attempts)))
            .returning({ id: schema.mangaImports.id })

          if (!updated)
            throw new Error('Import superseded')
        }

        await trace?.progress(completed.length, imageEntries.length)
      },
    )

    const uploadedPages = pages.map(({ imageBytes, ...page }) => {
      chapter = chapters.get(page.pageNum) ?? chapter

      if (chapter)
        chapter.imageBytes = (chapter.imageBytes ?? 0) + imageBytes

      return page
    })

    await trace?.enter('database')
    const bookId = await db.transaction(async (tx) => {
      const [insertedBook] = await tx.insert(schema.books).values({
        userId,
        type: 'manga',
        title,
        ...bookSearchFields({ title, author }),
        author,
        coverUrl,
        filePath: mangaDir,
        language,
        totalPages: uploadedPages.length,
        toc: JSON.stringify(toc),
      }).returning({ id: schema.books.id })

      const bId = insertedBook.id
      const pagesToInsert = uploadedPages.map(page => ({
        bookId: bId,
        ...page,
      }))

      const chunkSize = 1000

      for (let i = 0; i < pagesToInsert.length; i += chunkSize) {
        const chunk = pagesToInsert.slice(i, i + chunkSize)
        await tx.insert(schema.mangaPages).values(chunk).onConflictDoNothing()
      }

      await tx.insert(schema.readingProgress).values({
        bookId: bId,
        userId,
        currentPage: 1,
      }).onConflictDoNothing()

      if (job) {
        const [committed] = await tx.update(schema.mangaImports).set({ state: 'committed', bookId: bId, updated: Date.now(), pages: [] }).where(and(eq(schema.mangaImports.id, job.id), eq(schema.mangaImports.state, 'running'), eq(schema.mangaImports.attempts, job.attempts))).returning({ id: schema.mangaImports.id })

        if (!committed)
          throw new Error('Import superseded')
      }

      return bId
    })

    return bookId
  }
  catch (error) {
    if (!importId)
      await cleanupMangaAssets(storageFolder, coverKey)

    throw error
  }
  finally {
    if (!importId)
      await unlink(filePath).catch(() => {})
  }
}

function imageMime(extension: string): string {
  return extension === '.jpg' ? 'image/jpeg' : `image/${extension.slice(1)}`
}

async function readImageMetadata(bytes: Uint8Array) {
  // Use the same decoder and EXIF orientation as OCR. Bun.Image needs
  // a platform codec for AVIF even on machines where sharp supports it.
  const metadata = await parseBookContent(() => sharp(bytes).metadata())
  const { width, height } = metadata.autoOrient
  const format = metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format

  if (!width || !height || !['jpeg', 'png', 'webp', 'avif'].includes(format))
    throw unreadableBook('The archive contains an unreadable image')

  return { width, height, format }
}

async function cleanupMangaAssets(folder: string, coverKey?: string) {
  await storageService.deleteFolder(`${folder}/`).catch(() => {})

  if (coverKey)
    await storageService.deleteFile(coverKey).catch(() => {})
}

export async function appendMangaChapter(
  book: { id: number, filePath: string, publicStatus: string, isPublic: boolean },
  chapterTitle: string,
  files: File[],
  context: IdempotencyContext,
) {
  const folder = `books/${path.basename(book.filePath)}/${crypto.randomUUID()}`
  let coverKey: string | undefined

  try {
    const pages: { imageUrl: string, imageWidth: number, imageHeight: number }[] = []
    const trace = currentImport()
    await trace?.enter('pages')
    const sortedFiles = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

    for (const [index, file] of sortedFiles.entries()) {
      const bytes = await file.bytes()
      const { width, height, format } = await readImageMetadata(bytes)
      const ext = `.${format}`
      const imageUrl = await uploadImportAsset(
        `${folder}/page_${index + 1}${ext}`,
        bytes,
        imageMime(ext),
        index + 1,
      )
      await trace?.progress(index + 1, files.length)

      pages.push({ imageUrl, imageWidth: width, imageHeight: height })
    }

    const existingBook = await db.query.books.findFirst({ where: eq(schema.books.id, book.id) })

    if (!existingBook)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    let preUploadedCoverUrl: string | null = null

    if (existingBook.totalPages === 0 && !existingBook.coverUrl && sortedFiles.length > 0) {
      const firstFile = sortedFiles[0]
      const ext = path.extname(pages[0].imageUrl)
      coverKey = `covers/${crypto.randomUUID()}${ext}`
      await uploadImportAsset(coverKey, await firstFile.bytes(), imageMime(ext))
      preUploadedCoverUrl = `/api/uploads/${coverKey}`
    }

    await trace?.enter('database')
    const committed = await commitOnce(context, async (tx) => {
      const currentBook = await tx.query.books.findFirst({ where: eq(schema.books.id, book.id) })

      if (!currentBook || currentBook.userId !== context.userId)
        throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

      if (isBookPublished(currentBook) || currentBook.publicStatus !== book.publicStatus || currentBook.isPublic !== book.isPublic)
        throw new AppError(409, ERROR_CODES.BOOK.STALE_REVIEW, 'Publication status changed while adding chapter')

      const startPageNum = currentBook.totalPages + 1
      const coverUrl = currentBook.coverUrl || preUploadedCoverUrl

      const pagesToInsert = pages.map((page, index) => ({
        ...page,
        bookId: book.id,
        pageNum: startPageNum + index,
      }))
      const chunkSize = 1000

      for (let i = 0; i < pagesToInsert.length; i += chunkSize) {
        await tx.insert(schema.mangaPages).values(pagesToInsert.slice(i, i + chunkSize))
      }

      const toc: TocItem[] = JSON.parse(currentBook.toc || '[]')

      if (chapterTitle) {
        const order = toc.length
        toc.push({
          id: `chap-${order}`,
          href: '',
          title: chapterTitle,
          order,
          level: 1,
          pageNum: startPageNum,
          imageBytes: files.reduce((total, file) => total + file.size, 0),
        })
      }

      await tx.update(schema.books).set({
        totalPages: currentBook.totalPages + pages.length,
        toc: JSON.stringify(toc),
        coverUrl,
        reviewRevision: currentBook.reviewRevision + 1,
        updatedAt: new Date().toISOString(),
      }).where(eq(schema.books.id, book.id))

      return { folder, coverUrl }
    })

    // A replay or a concurrent writer may already have supplied these assets.
    if (committed.folder !== folder)
      await cleanupMangaAssets(folder, coverKey)
    else if (coverKey && committed.coverUrl !== preUploadedCoverUrl)
      await storageService.deleteFile(coverKey).catch(() => {})
  }
  catch (error) {
    await cleanupMangaAssets(folder, coverKey)
    throw error
  }
}
