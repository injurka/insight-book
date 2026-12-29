import type { ImportKind, ImportStage } from '@injurka/insight-book-contracts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { eq, lt } from 'drizzle-orm'
import { UPLOAD_STORAGE } from '../config'
import { db } from '../db'
import { importDiagnostics } from '../db/schema'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'
import { storageContext } from './s3-diagnostics'
import { storageService } from './storage.service'

export const IMPORT_RETENTION_MS = 30 * 86400_000

type Metrics = Partial<Omit<typeof importDiagnostics.$inferInsert, 'id' | 'kind' | 'stage' | 'storage' | 'updated'>>
interface Identity { id: string, kind: ImportKind }
interface WorkerJob { id: string, kind: 'manga' | 'book' }

export function importError(error: unknown) {
  if (error instanceof AppError)
    return error.statusCode === 504 ? 'WORKER_TIMEOUT' : error.code

  const code = error instanceof Error ? ('code' in error ? error.code : error.name) : null

  return typeof code === 'string' && /^\w{1,48}$/.test(code) ? code : 'UNKNOWN'
}

/** A diagnostics failure must not change the result of an import or trigger a retry. */
export async function recordImport({ id, kind }: Identity, stage: ImportStage, metrics: Metrics = {}) {
  const fields = { stage, storage: UPLOAD_STORAGE, updated: Date.now(), ...metrics }
  const level = fields.error ? 'warn' : 'info'
  logger[level]({ jobId: id, kind, ...fields }, '[Import]')

  try {
    await db.insert(importDiagnostics).values({ id, kind, ...fields }).onConflictDoUpdate({ target: importDiagnostics.id, set: fields })
  }
  catch {
    logger.warn({ jobId: id, kind, stage }, '[Import] Could not persist diagnostics')
  }
}

export async function pruneImportDiagnostics() {
  await db.delete(importDiagnostics).where(lt(importDiagnostics.updated, Date.now() - IMPORT_RETENTION_MS))
}

export function queueImport(job: WorkerJob, fields: Metrics = {}) {
  // Retain the last error across attempts, but never mix their timings.
  return recordImport(job, 'queue', {
    queuedAt: Date.now(),
    workerStarted: null,
    parseMs: null,
    writes: null,
    writeErrors: null,
    coverMs: null,
    pagesMs: null,
    writeMaxMs: null,
    writeMeanMs: null,
    slowPage: null,
    decodeMaxMs: null,
    dbMs: null,
    ...fields,
  })
}

/** The worker may die before reporting its last stage to the parent process. */
export async function recordWorkerFailure(job: WorkerJob, error: unknown) {
  const last = await db.query.importDiagnostics.findFirst({ where: eq(importDiagnostics.id, job.id) }).catch(() => undefined)

  if (last?.stage === 'committed' || last?.stage === 'done')
    return

  const stage = job.kind === 'manga' ? 'interrupted' : 'failed'

  if (last?.stage !== stage)
    await recordImport(job, stage, { error: importError(error), errorStage: last?.stage ?? 'worker' })
}

// Keep concurrent imports isolated without passing diagnostic parameters through
// each format-specific parser. Worker boundaries explicitly propagate the job ID.
const context = new AsyncLocalStorage<ImportTrace>()
export const currentImport = () => context.getStore()

class ImportTrace {
  private stage: ImportStage = 'parse'
  private since = performance.now()
  private lastProgress = 0
  private writeMs = 0
  private longest = -1
  private metrics: Metrics = {}

  constructor(readonly job: Identity) {}

  async enter(stage: ImportStage, fields: Metrics = {}) {
    const elapsed = Math.round(performance.now() - this.since)

    switch (this.stage) {
      case 'archive':
      case 'parse':
        this.metrics.parseMs = elapsed
        break
      case 'cover':
        this.metrics.coverMs = elapsed
        break
      case 'pages':
        this.metrics.pagesMs = elapsed
        break
      case 'database':
        this.metrics.dbMs = elapsed
        break
    }

    this.stage = stage
    Object.assign(this.metrics, fields)
    await recordImport(this.job, stage, this.metrics)
    this.since = performance.now()
  }

  async progress(saved: number, total: number) {
    this.metrics.saved = saved
    this.metrics.total = total
    const now = performance.now()

    if (this.lastProgress && now - this.lastProgress < 10_000)
      return

    this.lastProgress = now
    await recordImport(this.job, this.stage, { ...this.metrics, pagesMs: Math.round(now - this.since) })
  }

  bookSaved(bookId: number) {
    this.metrics.bookId = bookId
  }

  decoded(ms: number) {
    this.metrics.decodeMaxMs = Math.max(this.metrics.decodeMaxMs ?? 0, Math.round(ms))
  }

  async write<T>(operation: () => Promise<T>, page?: number): Promise<T> {
    const start = performance.now()
    const { id: jobId, kind } = this.job
    const warning = setTimeout(() => {
      logger.warn({ jobId, kind, page, elapsedMs: Math.round(performance.now() - start) }, '[Import] Waiting for storage')
    }, 10_000)

    try {
      const result = await storageContext.run({ jobId, page }, operation)
      const elapsed = performance.now() - start
      this.writeMs += elapsed
      this.metrics.writes = (this.metrics.writes ?? 0) + 1
      this.metrics.writeMeanMs = Math.round(this.writeMs / this.metrics.writes)

      if (elapsed > this.longest) {
        this.longest = elapsed
        this.metrics.writeMaxMs = Math.round(elapsed)
        this.metrics.slowPage = page ?? null
      }

      return result
    }
    catch (error) {
      this.metrics.writeErrors = (this.metrics.writeErrors ?? 0) + 1
      logger.warn({ jobId, kind, page, error: importError(error) }, '[Import] Storage write failed')
      throw error
    }
    finally {
      clearTimeout(warning)
    }
  }

  async run<T>(
    initial: ImportStage,
    fields: Metrics,
    action: () => Promise<T>,
    finish: 'done' | 'committed',
  ) {
    this.stage = initial
    await recordImport(this.job, initial, fields)
    this.since = performance.now()

    try {
      const result = await storageContext.run({ jobId: this.job.id }, () => context.run(this, action))
      await this.enter(finish)

      return result
    }
    catch (error) {
      await this.enter(this.job.kind === 'manga' ? 'interrupted' : 'failed', { errorStage: this.stage, error: importError(error) })
      throw error
    }
  }
}

export function observeImport<T>(kind: Exclude<ImportKind, WorkerJob['kind']>, fields: Metrics, action: () => Promise<T>) {
  const trace = new ImportTrace({ id: crypto.randomUUID(), kind })

  return trace.run(
    'parse',
    { started: Date.now(), ...fields },
    action,
    'done',
  )
}

export function observeBookWorker(job: WorkerJob, action: () => Promise<number>) {
  const trace = new ImportTrace(job)
  const manga = job.kind === 'manga'

  return trace.run(
    manga ? 'archive' : 'parse',
    { workerStarted: Date.now() },
    async () => {
      const id = await action()
      trace.bookSaved(id)

      return id
    },
    manga ? 'committed' : 'done',
  )
}

export function uploadImportAsset(
  key: string,
  bytes: Uint8Array | ArrayBuffer,
  contentType: string,
  page?: number,
) {
  const write = () => storageService.uploadFile(key, bytes, contentType)

  return currentImport()?.write(write, page) ?? write()
}
