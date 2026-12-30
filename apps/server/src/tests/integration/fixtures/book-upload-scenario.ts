/* eslint-disable antfu/no-top-level-await */
import type { TocItem } from '../../../types'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import AdmZip from 'adm-zip'
import { eq, sql } from 'drizzle-orm'
import { getTableConfig, SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { Elysia } from 'elysia'
import { parse } from 'node-html-parser'
import { BOOKS_PATH, MAX_REQUEST_BODY_SIZE, UPLOADS_PATH } from '../../../config'
import { bookController, uploadsController } from '../../../controllers/book.controller'
import { client, db } from '../../../db'
import * as schema from '../../../db/schema'
import { BookRepository } from '../../../repositories/book.repository'
import { reviewBook } from '../../../services/admin-review'
import { BookService } from '../../../services/book.service'
import { beginImport, importStatus, recoverImports } from '../../../services/manga-import.service'
import { storageService } from '../../../services/storage.service'
import { compressData } from '../../../utils/compression'
import { handleElysiaError } from '../../../utils/errors'
import { hashSentence } from '../../../utils/helpers'
import { terminatePool } from '../../../workers/worker-client'
import { png, uploadFixtures, widePng } from './book-upload-fixtures'

async function seedDatabase() {
  const dialect = new SQLiteSyncDialect()

  for (const table of [schema.users, schema.importDiagnostics, schema.mangaImports, schema.books, schema.bookStats, schema.bookPages, schema.mangaPages, schema.readingProgress, schema.nlpCache, schema.llmCache, schema.bookLlmCache]) {
    const config = getTableConfig(table)
    const columns = config.columns.map((column) => {
      const defaultValue = column.default === undefined ? '' : ` DEFAULT ${dialect.sqlToQuery(sql`${column.default}`.inlineParams()).sql}`

      return `"${column.name}" ${column.getSQLType()}${column.primary ? ' PRIMARY KEY' : ''}${column.notNull ? ' NOT NULL' : ''}${defaultValue}`
    })

    for (const key of config.primaryKeys)
      columns.push(`PRIMARY KEY (${key.columns.map(column => `"${column.name}"`).join(',')})`)

    for (const key of config.uniqueConstraints)
      columns.push(`UNIQUE (${key.columns.map(column => `"${column.name}"`).join(',')})`)

    await db.run(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`))
  }

  await db.insert(schema.users).values({ id: 1, username: 'upload-test', passwordHash: 'unused', bookLimit: null })
}

async function verifySentenceCoverage(baseUrl: URL) {
  const [book] = await db.insert(schema.books).values({
    userId: 1,
    title: 'Sentence coverage',
    filePath: 'sentence-coverage',
    totalPages: 1,
    language: 'en',
  }).returning({ id: schema.books.id })
  await db.insert(schema.bookPages).values({
    bookId: book.id,
    pageNum: 1,
    content: '<p>Same <em>sentence.</em> Same sentence.</p><p>Untranslated; also untranslated.</p>',
  })

  const entries = [
    { sentence: 'Same sentence.', targetLanguage: 'ru', translation: 'То же предложение.' },
    { sentence: 'Same', targetLanguage: 'ru', translation: 'То же' },
    { sentence: 'Untranslated; also untranslated.', targetLanguage: 'ru', translation: 'Старый фрагмент.' },
    { sentence: 'Untranslated;', targetLanguage: 'ru', translation: '' },
    { sentence: 'Also untranslated.', targetLanguage: 'zh', translation: '未翻译。' },
  ]

  const analyses = entries.map(({ sentence, targetLanguage, translation }) => ({
    sentence,
    language: 'en',
    targetLanguage,
    sentenceHash: hashSentence(sentence, 'en', targetLanguage),
    analysis: compressData(JSON.stringify({ translation })),
  }))
  await db.insert(schema.llmCache).values(analyses)
  await db.insert(schema.bookLlmCache).values(analyses.map(({ sentenceHash }) => ({ bookId: book.id, sentenceHash, type: 'sentence' })))

  for (const [language, translated] of [['ru', 2], ['zh', 1]] as const) {
    const response = await fetch(new URL(`/api/books/${book.id}/sentence-coverage?targetLang=${language}`, baseUrl))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { translated, total: 4 })
  }
}

const api = new Elysia().onError(handleElysiaError).use(bookController).use(uploadsController).compile()
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  maxRequestBodySize: MAX_REQUEST_BODY_SIZE,
  fetch: request => api.handle(request),
})

function multipart(endpoint: string, form: FormData) {
  return fetch(new URL(`/api/books/${endpoint}`, server.url), { method: 'POST', body: form })
}

function upload(name: string, content: string | Uint8Array<ArrayBufferLike>, background = false) {
  const form = new FormData()
  form.append('file', new File([typeof content === 'string' ? content : Uint8Array.from(content)], name, { type: 'application/octet-stream' }))

  return multipart(background ? 'upload?background=1' : 'upload', form)
}

async function successfulBook(response: Response, label: string) {
  const result = await response.json() as { book: typeof schema.books.$inferSelect, success: boolean }
  assert.equal(response.status, 200, `${label}: ${JSON.stringify(result)}`)
  assert.equal(result.success, true, label)

  return result.book
}

async function checkCover(coverUrl: string | null) {
  assert(coverUrl)
  const cover = await fetch(new URL(coverUrl, server.url))
  assert.equal(cover.status, 200)
  assert.equal(cover.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), png)
}

async function verifyComic(
  bookId: number,
  totalPages: number,
  toc: TocItem[],
  name: string,
) {
  assert.deepEqual(toc.map(item => [item.title, item.pageNum]), [['Second page', 2]], name)
  const pages = await db.query.mangaPages.findMany({ where: eq(schema.mangaPages.bookId, bookId) })
  assert.equal(pages.length, totalPages, name)

  for (const page of pages) {
    assert.equal(page.imageWidth, page.pageNum, name)
    assert.equal(page.imageHeight, 1, name)
    const asset = await storageService.getFile(page.imageUrl!)
    assert(asset)
    assert.deepEqual(Buffer.from(asset.buffer), page.pageNum === 1 ? png : widePng, name)
  }
}

async function verifyText(
  fixture: (typeof uploadFixtures)[number],
  bookId: number,
  totalPages: number,
  toc: TocItem[],
  name: string,
) {
  const pages = await db.query.bookPages.findMany({
    where: eq(schema.bookPages.bookId, bookId),
    orderBy: (table, { asc }) => [asc(table.pageNum)],
  })
  assert.equal(pages.length, totalPages, name)
  assert.deepEqual(pages.map(page => page.pageNum), pages.map((_, index) => index + 1), name)

  const textPages = pages.map(page => parse(page.content).textContent)

  const body = 'body' in fixture ? fixture.body : undefined
  const headingTitle = 'toc' in fixture ? fixture.toc : undefined

  if (body)
    assert(textPages.some(page => page.includes(body)), `${name}: missing expected body`)

  if (headingTitle) {
    const heading = toc.find(item => item.title === headingTitle)
    assert(heading?.pageNum, `${name}: missing chapter ${headingTitle}`)
    assert(textPages[heading.pageNum - 1].includes(headingTitle), `${name}: chapter links to the wrong page`)
  }

  if (fixture.type === 'epub') {
    assert.deepEqual(toc.map(item => [item.title, item.level, item.pageNum]), [['第二章', 1, 2], ['小节标题', 2, 4], ['插图一', 1, 5], ['插图二', 1, 6]], name)
    const assetRe = new RegExp(`/api/books/${bookId}/assets/[a-f0-9]{16}\\.webp`)
    assert.equal(totalPages, 6, name)

    for (const page of pages.slice(-2)) {
      assert(assetRe.test(page.content), `${name}: expected isolated illustration page`)
      assert.equal(parse(page.content).querySelectorAll('img').length, 1, name)
      assert.equal(parse(page.content).textContent.trim(), '', name)
    }

    const imagePage = pages.find(page => assetRe.test(page.content))
    assert(imagePage, `${name}: expected extracted book asset URL in book_pages`)
    assert(pages.every(page => !page.content.includes('data:image/')), `${name}: expected no base64 data:image in SQLite book_pages`)

    const pageRes = await fetch(new URL(`/api/books/${bookId}/page/${imagePage.pageNum}?sync=true`, server.url))
    assert.equal(pageRes.status, 200, name)
    const pagePayload = await pageRes.json() as { content: string }
    const signedMatch = pagePayload.content.match(new RegExp(`/api/books/${bookId}/assets/[a-f0-9]{16}\\.webp\\?exp=\\d+&sig=[A-Za-z0-9_-]+`))
    assert(signedMatch, `${name}: expected signed book asset URL in GET /page response`)

    const assetRes = await fetch(new URL(signedMatch[0], server.url))
    assert.equal(assetRes.status, 200, `${name}: signed book asset request failed`)
    assert.equal(assetRes.headers.get('content-type'), 'image/webp', name)
  }

  if (fixture.type === 'pdf')
    assert.equal(toc[0]?.id, 'pdf-toc-0', name)

  if (fixture.type === 'fb2') {
    const contents = textPages.join('')
    assert.deepEqual(toc.map(item => [item.title, item.level]), [['第二章', 1], ['小节标题', 2]], name)
    assert(contents.indexOf('小节正文') < contents.indexOf('章节结尾'), name)
  }
}

async function verifyUpload(fixture: (typeof uploadFixtures)[number], name: string) {
  const background = name.endsWith('.cbz')
  let response = await upload(name, fixture.bytes, background)

  if (background) {
    const { jobId } = await response.json() as { jobId: string }
    assert(jobId)
    do {
      await Bun.sleep(20)
      response = await fetch(new URL(`/api/books/upload/${jobId}`, server.url))
      assert.equal(response.status, 200)
    } while ('jobId' in (await response.clone().json() as object))
  }

  const book = await successfulBook(response, name)
  assert.equal(book.type, fixture.type, name)
  assert.equal(book.language, fixture.language, name)

  if ('title' in fixture) {
    assert.equal(book.title, fixture.title, name)
    assert.equal(book.author, 'Author Name', name)
  }

  if ('cover' in fixture)
    await checkCover(book.coverUrl)

  const progress = await db.query.readingProgress.findFirst({ where: eq(schema.readingProgress.bookId, book.id) })
  assert.equal(progress?.currentPage, 1, name)
  assert(book.totalPages > 0, name)
  const tocResult = await fetch(new URL(`/api/books/${book.id}/toc`, server.url))
  assert.equal(tocResult.status, 200, name)
  const toc = await tocResult.json() as TocItem[]
  assert(toc.every(item => Number.isInteger(item.pageNum) && item.pageNum! >= 1 && item.pageNum! <= book.totalPages), name)

  if (fixture.type === 'manga') {
    await verifyComic(
      book.id,
      book.totalPages,
      toc,
      name,
    )
  }
  else {
    await verifyText(
      fixture,
      book.id,
      book.totalPages,
      toc,
      name,
    )
  }

  const diagnostic = await db.query.importDiagnostics.findFirst({ where: eq(schema.importDiagnostics.bookId, book.id) })
  assert.equal(diagnostic?.kind, book.type === 'manga' ? 'manga' : 'book', name)
  assert.equal(diagnostic.stage, 'done', name)
  assert.equal(diagnostic.total, book.totalPages, name)
  assert.equal(typeof diagnostic.parseMs, 'number', name)
  assert.equal(typeof diagnostic.dbMs, 'number', name)
  assert(!JSON.stringify(diagnostic).includes(name))
  process.stdout.write(`OK ${name}\n`)
}

async function expectUploadError(
  name: string,
  bytes: string | Uint8Array<ArrayBufferLike>,
  status: number,
  code: string,
) {
  const previousBookCount = await db.$count(schema.books)
  const before = (await readdir(UPLOADS_PATH, { recursive: true })).sort()
  const response = await upload(name, bytes)
  const body = await response.json()

  assert.equal(response.status, status, `${name}: ${JSON.stringify(body)}`)
  assert.equal(body.code, code, name)
  assert.equal(await db.$count(schema.books), previousBookCount, name)
  assert.deepEqual((await readdir(UPLOADS_PATH, { recursive: true })).sort(), before, `${name}: leftover upload artifacts`)
}

async function verifyCustomManga() {
  const create = await fetch(new URL('/api/books/custom', server.url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Custom manga',
      text: '',
      targetLang: 'ru',
      type: 'manga',
      language: 'zh',
    }),
  })
  const book = await successfulBook(create, 'custom manga')
  function append(title: string, image: Buffer) {
    const form = new FormData()
    form.set('chapterTitle', title)
    form.append('files', new File([new Uint8Array(image)], '2', { type: 'image/png' }))

    return multipart(`${book.id}/manga-chapter`, form)
  }

  const first = await successfulBook(await append('First chapter', png), 'first chapter')
  await checkCover(first.coverUrl)
  const pending = await fetch(new URL(`/api/books/${book.id}`, server.url), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publicStatus: 'pending' }),
  })
  assert.equal(pending.status, 200)
  const initialReview = await reviewBook(book.id)
  assert.equal((await append('Broken chapter', Buffer.from('not an image'))).status, 422)
  assert.equal((await reviewBook(book.id)).revision, initialReview.revision)
  const second = await successfulBook(await append('Second chapter', png), 'second chapter')
  const chapterReview = await reviewBook(book.id)
  assert.notEqual(chapterReview.revision, initialReview.revision)
  assert.equal(second.totalPages, 2)
  assert.equal(second.coverUrl, first.coverUrl)
  assert.deepEqual((JSON.parse(second.toc!) as TocItem[]).map(item => [item.title, item.pageNum]), [
    ['First chapter', 1],
    ['Second chapter', 2],
  ])
  const cover = new FormData()
  cover.append('file', new File([new Uint8Array(widePng)], 'cover.png', { type: 'image/png' }))
  const replaced = await fetch(new URL(`/api/books/${book.id}/cover`, server.url), { method: 'PATCH', body: cover })
  assert.equal(replaced.status, 200)
  const coverReview = await reviewBook(book.id)
  assert.notEqual(coverReview.coverUrl, chapterReview.coverUrl)
  assert.notEqual(coverReview.revision, chapterReview.revision)
  await verifyPublicationDuringOwnerWrite(book.id)
}

async function verifyPublicationDuringOwnerWrite(id: number) {
  const repository = new BookRepository()
  const service = new BookService(repository)
  const cover = await repository.getOldBookForCover(id)
  const deletion = await repository.getBookForDeletion(id)
  const files = (await readdir(UPLOADS_PATH, { recursive: true })).sort()

  // Both operations read the pending book before the moderator publishes it.
  repository.getOldBookForCover = async () => cover
  repository.getBookForDeletion = async () => deletion
  await db.update(schema.books).set({
    isPublic: true,
    publicStatus: 'public',
    reviewRevision: sql`${schema.books.reviewRevision} + 1`,
  }).where(eq(schema.books.id, id))

  const file = new File([new Uint8Array(widePng)], 'new-cover.png', { type: 'image/png' })
  await assert.rejects(service.updateCover(id, 1, file), { statusCode: 409 })
  await assert.rejects(service.deleteBook(id, 1), { statusCode: 409 })
  await assert.rejects(new BookService().updateCover(id, 1, file), { statusCode: 403 })
  const form = new FormData()
  form.append('files', file)
  assert.equal((await multipart(`${id}/manga-chapter`, form)).status, 403)
  const published = await reviewBook(id)
  assert.equal(published.publicStatus, 'public')
  assert.equal(published.coverUrl, cover?.coverUrl)
  assert.deepEqual((await readdir(UPLOADS_PATH, { recursive: true })).sort(), files)

  const remove = () => fetch(new URL(`/api/books/${id}`, server.url), { method: 'DELETE' })
  assert.equal((await remove()).status, 403)
  await db.update(schema.books).set({ isPublic: false, publicStatus: 'rejected' }).where(eq(schema.books.id, id))
  assert.equal((await remove()).status, 200)
  assert.equal(await db.query.books.findFirst({ where: eq(schema.books.id, id) }), undefined)
}

async function verifyImportRecovery() {
  const before = (await readdir(UPLOADS_PATH, { recursive: true })).sort()
  const { jobId } = await beginImport(1, 'abandoned.cbz', 10)
  await assert.rejects(importStatus(2, jobId))
  await Bun.write(`${BOOKS_PATH}/${jobId}.cbz`, 'partial')
  await db.update(schema.mangaImports).set({ updated: 0 }).where(eq(schema.mangaImports.id, jobId))
  await recoverImports()
  await assert.rejects(importStatus(1, jobId))

  const { jobId: interrupted } = await beginImport(1, 'interrupted.cbz', 10)
  const cover = `covers/${interrupted}.jpg`
  await storageService.uploadFile(cover, png)
  await storageService.uploadFile(`books/${interrupted}/page_1.png`, png)
  await db.update(schema.mangaImports).set({ state: 'running', attempts: 3, cover }).where(eq(schema.mangaImports.id, interrupted))
  const original = storageService.deleteFolder

  try {
    storageService.deleteFolder = async () => {
      throw new Error('test cleanup outage')
    }
    await recoverImports()
    const pending = await db.query.mangaImports.findFirst({ where: eq(schema.mangaImports.id, interrupted) })
    assert.equal(pending?.state, 'cleanup')
  }
  finally {
    storageService.deleteFolder = original
  }

  await recoverImports()
  assert.deepEqual((await readdir(UPLOADS_PATH, { recursive: true })).sort(), before)
  // Simulate an in-flight write that reached storage after the first sweep.
  await storageService.uploadFile(`books/${interrupted}/page_2.png`, png)
  await db.update(schema.mangaImports).set({ updated: 0 }).where(eq(schema.mangaImports.id, interrupted))
  await recoverImports()
  assert.deepEqual((await readdir(UPLOADS_PATH, { recursive: true })).sort(), before)
}

async function verifyChunks() {
  const zip = new AdmZip()
  zip.addFile('1.png', png)
  const bytes = zip.toBuffer()
  const response = await fetch(new URL('/api/books/upload/start', server.url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: 'chunks.cbz', size: bytes.length }),
  })
  const { jobId } = await response.json() as { jobId: string }
  assert(jobId)
  const body = new FormData()
  body.append('file', new File([Uint8Array.from(bytes)], 'part.bin'))
  const send = (offset: number) => multipart(`upload/${jobId}/chunk?offset=${offset}`, body)
  assert.equal((await send(1)).status, 400)
  const count = await db.$count(schema.books)
  assert.equal((await send(0)).status, 200)
  assert.equal((await send(0)).status, 200)

  for (let i = 0; i < 200; i++) {
    const row = await db.query.importDiagnostics.findFirst({ where: eq(schema.importDiagnostics.id, jobId) })

    if (row?.stage === 'done')
      break

    await Bun.sleep(20)
  }

  assert.equal(await db.$count(schema.books), count + 1)
  const metrics = await db.query.importDiagnostics.findFirst({ where: eq(schema.importDiagnostics.id, jobId) })
  assert.equal(metrics?.stage, 'done')
  assert.equal(metrics.saved, 1)
  assert.equal(metrics.writes, 2)
  assert(metrics.slowPage === 1 || metrics.slowPage === null)
  assert.equal(typeof metrics.dbMs, 'number')
  assert.equal(typeof metrics.writeMeanMs, 'number')
  assert(!JSON.stringify(metrics).includes('chunks.cbz'))
}

try {
  await seedDatabase()
  const uploads = uploadFixtures.flatMap(fixture => fixture.names.map(name => ({ fixture, name })))
  // The first pair reaches the upload route while workers initialize.
  await Promise.all(uploads.slice(0, 2).map(({ fixture, name }) => verifyUpload(fixture, name)))

  for (const { fixture, name } of uploads.slice(2))
    await verifyUpload(fixture, name)

  await expectUploadError(
    'unknown.bin',
    'not a book',
    400,
    'INVALID_FILE_TYPE',
  )
  await expectUploadError(
    'empty.txt',
    '',
    422,
    'UNREADABLE_BOOK',
  )
  await expectUploadError(
    'blank.txt',
    ' \n\t',
    422,
    'UNREADABLE_BOOK',
  )
  await expectUploadError(
    'invalid.srt',
    'no valid subtitle cues',
    422,
    'UNREADABLE_BOOK',
  )
  await expectUploadError(
    'invalid.fb2',
    '<xml/>',
    422,
    'UNREADABLE_BOOK',
  )

  for (const name of ['bad.epub', 'bad.docx', 'bad.pdf', 'bad.mobi', 'bad.cbr']) {
    await expectUploadError(
      name,
      'damaged container',
      422,
      'UNREADABLE_BOOK',
    )
  }

  const noImages = new AdmZip()
  noImages.addFile('details.txt', Buffer.from('Comic metadata without images'))
  await expectUploadError(
    'no-images.cbz',
    noImages.toBuffer(),
    400,
    'MANGA_NO_IMAGES',
  )
  const badImage = new AdmZip()
  badImage.addFile('1.png', png)
  badImage.addFile('2.png', Buffer.from('broken image'))
  await expectUploadError(
    'bad-image.cbz',
    badImage.toBuffer(),
    422,
    'UNREADABLE_BOOK',
  )

  assert((await readdir(BOOKS_PATH, { withFileTypes: true })).every(entry => entry.isDirectory()), 'temporary source files were left in the books directory')
  await verifyChunks()
  await verifyImportRecovery()
  await verifyCustomManga()
  const diagnostics = await db.select().from(schema.importDiagnostics)
  assert(diagnostics.some(row => row.kind === 'chapter' && row.stage === 'done' && row.writes))
  assert(diagnostics.some(row => row.format === 'epub' && row.stage === 'failed' && row.error))
  await verifySentenceCoverage(server.url)

  const oversized = await upload('oversized.txt', new Uint8Array(MAX_REQUEST_BODY_SIZE + 1))
  assert.equal(oversized.status, 413)
  const missingFile = await multipart('upload', new FormData())
  assert.equal(missingFile.status, 400)
  await db.update(schema.users).set({ bookLimit: 0 }).where(eq(schema.users.id, 1))
  await expectUploadError(
    'quota.txt',
    'Readable book rejected by quota',
    403,
    'BOOK_LIMIT_EXCEEDED',
  )
}
finally {
  await server.stop(true)
  terminatePool()
  client.close()
}
