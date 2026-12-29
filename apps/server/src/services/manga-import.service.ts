import { open, rm } from 'node:fs/promises'
import path from 'node:path'
import { and, eq, inArray, lt, or } from 'drizzle-orm'
import { BOOKS_PATH } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { mangaImports as jobs } from '../db/schema'
import { bookRepository } from '../repositories/book.repository'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'
import { runWorkerTask } from '../workers/worker-client'
import { resolveBookUploadFormat } from './book-upload-format'
import { importError, queueImport, recordImport, recordWorkerFailure } from './import-diagnostics'
import { checkBookLimit } from './limits.service'
import { storageService } from './storage.service'

type Job = typeof jobs.$inferSelect
const chunkSize = 4 * 1024 * 1024
const hour = 3600_000
const busy = new Set<string>()
const source = (id: string) => path.join(BOOKS_PATH, `${id}.cbz`)
const byId = (id: string) => eq(jobs.id, id)
const invalid = () => new AppError(400, ERROR_CODES.BOOK.INVALID_FILE_TYPE, 'Invalid manga upload')

async function owned(userId: number, id: string) {
  const job = await db.query.mangaImports.findFirst({ where: and(byId(id), eq(jobs.userId, userId)) })

  if (!job)
    throw new AppError(404, ERROR_CODES.BOOK.MANGA_NOT_FOUND, 'Import not found')

  return job
}

export async function importStatus(userId: number, id: string) {
  const job = await owned(userId, id)

  if (job.bookId) {
    const book = await bookRepository.findFirstBook(job.bookId)

    if (!book || book.userId !== userId)
      throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

    return { success: true, book }
  }

  if (['cleanup', 'failed'].includes(job.state))
    throw new AppError(422, ERROR_CODES.BOOK.UNREADABLE_BOOK, 'Manga import failed')

  return { jobId: id, saved: job.pages.length, total: job.total, received: job.received }
}

export async function beginImport(userId: number, filename: string, size: number) {
  const format = await resolveBookUploadFormat(new File([], filename))

  if (format?.worker !== 'processCbz' || !Number.isSafeInteger(size) || size <= 0)
    throw invalid()

  if (size > 500 * 1024 * 1024) {
    throw new AppError(
      413,
      ERROR_CODES.BOOK.FILE_TOO_LARGE,
      'Maximum archive size is 500 MB',
      { maxMb: 500 },
    )
  }

  await checkBookLimit(userId)
  const id = crypto.randomUUID()
  await db.transaction(async (tx) => {
    const active = await tx.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.userId, userId), inArray(jobs.state, ['upload', 'running', 'queued'])))

    if (active.length >= 3)
      throw new AppError(429, ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR, 'Too many active imports')

    await tx.insert(jobs).values({
      id,
      userId,
      filename,
      size,
      updated: Date.now(),
    })
  })

  await recordImport({ id, kind: 'manga' }, 'upload', { format: format.extension.slice(1), started: Date.now(), size, received: 0 })

  return { jobId: id, chunkSize }
}

async function clean(job: Job) {
  try {
    await removeArtifacts(job)
  }
  catch (error) {
    await recordImport({ id: job.id, kind: 'manga' }, 'cleanup', { errorStage: 'cleanup', error: importError(error) })
    throw error
  }
}

async function removeArtifacts(job: Job) {
  await rm(source(job.id), { force: true })

  if (!job.bookId && job.cover) {
    await storageService.deleteFolder(`books/${job.id}/`, true)
    await storageService.deleteFile(job.cover, true)
  }

  if (job.state === 'failed') {
    await db.delete(jobs).where(byId(job.id))

    return
  }

  await recordImport({ id: job.id, kind: 'manga' }, job.bookId ? 'done' : 'failed', { bookId: job.bookId, saved: job.bookId ? job.total : job.pages.length, total: job.total })
  await db.update(jobs).set({ state: job.bookId ? 'done' : 'failed', updated: Date.now(), pages: [] }).where(byId(job.id))
}

async function processJob(id: string, synchronous = false) {
  let failure: unknown

  if (busy.has(id))
    return

  busy.add(id)

  try {
    const job = await db.query.mangaImports.findFirst({ where: byId(id) })

    if (!job)
      return

    if (job.state === 'upload') {
      if (job.updated >= Date.now() - hour)
        return

      await recordImport({ id, kind: 'manga' }, 'expired', { error: 'UPLOAD_EXPIRED', errorStage: 'upload' })
      await db.update(jobs).set({ state: 'cleanup' }).where(byId(id))

      return await clean(job)
    }

    if (job.state === 'cleanup' || job.state === 'failed' || job.bookId)
      return await clean(job)

    if (!['queued', 'running'].includes(job.state))
      return

    const runWithRetries = async () => {
      for (let attempt = job.attempts + 1; attempt <= 3; attempt++) {
        await db.update(jobs).set({ state: 'running', attempts: attempt, updated: Date.now() }).where(byId(id))

        try {
          await queueImport({ id, kind: 'manga' }, { attempt, size: job.size, received: job.received })
          await runWorkerTask('processCbz', { filePath: source(id), filename: job.filename, userId: job.userId, importId: id }, 5 * 60_000)
          break
        }
        catch (error) {
          failure = error
          await recordWorkerFailure({ id, kind: 'manga' }, error)

          if (error instanceof Error && /worker pool (?:has been )?terminated/i.test(error.message))
            return false

          const current = await owned(job.userId, id)

          if (current.bookId || (error instanceof AppError && error.statusCode < 500))
            break

          if (attempt < 3)
            await Bun.sleep(1000 * attempt)
        }
      }

      return true
    }

    if (!await runWithRetries())
      return

    // A worker can stop between committing the book and posting the result.
    await db.update(jobs).set({ state: 'cleanup' }).where(and(byId(id), eq(jobs.state, 'running')))
    const result = await owned(job.userId, id)
    await clean(result)

    if (!result.bookId && synchronous && failure)
      throw failure
  }
  catch (err) {
    if (synchronous)
      throw err

    logger.error({ err, id }, 'Manga import maintenance will retry')
  }
  finally {
    busy.delete(id)
  }
}

export async function appendImport(
  userId: number,
  id: string,
  offset: number,
  file: File,
  mode: 'chunk' | 'sync' | 'background' = 'chunk',
) {
  async function checkBusyUpload() {
    const current = await owned(userId, id)

    if (current.received === current.size)
      return { jobId: id, received: current.size }

    throw invalid()
  }

  if (busy.has(id)) {
    return await checkBusyUpload()
  }

  busy.add(id)
  let complete = false

  try {
    const job = await owned(userId, id)
    const received = offset + file.size

    if (!Number.isSafeInteger(offset) || offset < 0 || !file.size || received > job.size || (mode === 'chunk' && file.size !== Math.min(chunkSize, job.size - offset)))
      throw invalid()

    if (received <= job.received)
      return { jobId: id, received: job.received }

    if (job.state !== 'upload' || offset !== job.received)
      throw invalid()

    async function writeChunk() {
      const handle = await open(source(id), offset ? 'r+' : 'w')

      try {
        if ((await handle.stat()).size < offset)
          throw invalid()

        await handle.truncate(offset)
        let position = offset

        for await (const bytes of file.stream()) {
          let written = 0

          while (written < bytes.length) {
            const { bytesWritten } = await handle.write(
              bytes,
              written,
              bytes.length - written,
              position,
            )

            if (!bytesWritten)
              throw new Error('Empty manga upload write')

            written += bytesWritten
            position += bytesWritten
          }
        }

        if (position !== received)
          throw invalid()

        await handle.sync()
      }
      finally {
        await handle.close()
      }
    }

    await writeChunk()

    complete = received === job.size
    await db.update(jobs).set({ received, updated: Date.now(), state: complete ? 'queued' : 'upload' }).where(byId(id))

    if (complete)
      await recordImport({ id, kind: 'manga' }, 'queued', { received, uploaded: Date.now() })
    else if (!offset || Math.floor(offset / (32 * 1024 * 1024)) !== Math.floor(received / (32 * 1024 * 1024)))
      await recordImport({ id, kind: 'manga' }, 'upload', { received })

    return { jobId: id, received }
  }
  catch (error) {
    if (!(error instanceof AppError))
      await recordImport({ id, kind: 'manga' }, 'upload', { error: importError(error), errorStage: 'upload' })

    throw error
  }
  finally {
    busy.delete(id)

    if (complete) {
      if (mode === 'sync')
        await processJob(id, true)
      else
        void processJob(id)
    }
  }
}

export async function recoverImports() {
  await db.delete(jobs).where(and(eq(jobs.state, 'done'), lt(jobs.updated, Date.now() - 24 * hour)))
  // A remote PUT can finish after worker termination and the first deletion.
  const failed = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.state, 'failed'), lt(jobs.updated, Date.now() - hour)))
  await Promise.all(failed.map(job => processJob(job.id)))
  const pending = await db.select({ id: jobs.id }).from(jobs).where(or(and(eq(jobs.state, 'upload'), lt(jobs.updated, Date.now() - hour)), inArray(jobs.state, ['queued', 'running', 'cleanup', 'committed'])))
  await Promise.all(pending.map(job => processJob(job.id)))
}
