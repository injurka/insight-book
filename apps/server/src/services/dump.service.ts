import type { Client } from '@libsql/client'
import type { IStorageService } from './storage.service'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { CATALOG_DATABASE_URL, DATABASE_URL, DUMP_MEDIA } from '../config'
import { client, db } from '../db'
import { catalogClient } from '../db/catalog'
import * as schema from '../db/schema'
import { logger } from '../utils/logger'
import { catalogDumpDatabase, dumpManifestName, isDumpFile, mainDumpDatabase, readDumpManifest } from './dump-manifest'
import { dumpPriority } from './dump-priority'
import { storageContext } from './s3-diagnostics'
import { dumpStorageService, storageService } from './storage.service'

export interface DumpRuntimeOptions {
  mainClient?: Client
  catalogDbClient?: Client
  databaseUrl?: string
  catalogDatabaseUrl?: string
  dumpMedia?: boolean
  sourceStorage?: IStorageService
  targetDumpStorage?: IStorageService
  skipDumpLog?: boolean
}

export async function snapshotAndUploadSqlite(
  dbClient: Client,
  remoteKey: string,
  label: string,
  targetDumpStorage: IStorageService,
  log: (msg: string) => void,
  priority: ReturnType<typeof dumpPriority>,
): Promise<void> {
  const tmpPath = path.join(os.tmpdir(), `insight-book-dump-${crypto.randomUUID()}.sqlite`)

  try {
    log(`🗄️ Creating atomic SQLite snapshot for ${label} via VACUUM INTO...`)
    await dbClient.execute({ sql: 'VACUUM INTO ?', args: [tmpPath] })
    const file = Bun.file(tmpPath)
    await priority()
    await targetDumpStorage.uploadStream(remoteKey, { body: file.stream(), size: file.size, contentType: 'application/x-sqlite3' })
    log(`✅ Uploaded ${label} snapshot (${(file.size / (1024 * 1024)).toFixed(2)} MB)`)
  }
  finally {
    await rm(tmpPath, { force: true }).catch(() => {})
  }
}

async function copyPrefixToDump(
  prefix: string,
  dumpPrefix: string,
  sourceStorage: IStorageService,
  targetDumpStorage: IStorageService,
  log: (msg: string) => void,
  priority: ReturnType<typeof dumpPriority>,
): Promise<string[]> {
  await priority()
  const keys = await sourceStorage.listFilesInFolder(prefix, { strict: true })
  const files = keys.filter(key => !key.endsWith('/'))
  // Bound memory by active streams, independent of file size. Never publish a partial batch.
  const maxBytes = 16 * 1024 * 1024
  const transfers = new Set<Promise<void>>()
  let activeBytes = 0

  for (let i = 0; i < files.length;) {
    const concurrency = await priority()
    const results = await Promise.allSettled(files.slice(i, i + concurrency).map(async (key) => {
      if (!key.startsWith(prefix) || !isDumpFile(`uploads/${key}`))
        throw new Error(`Invalid dump path: ${key}`)

      const stream = await sourceStorage.openStream(key)

      if (!stream)
        throw new Error(`Could not read ${key} while creating dump`)

      // Files larger than the combined budget run alone and still stream.
      while (transfers.size && activeBytes + stream.size > maxBytes)
        await Promise.race(transfers)

      const gate = Promise.withResolvers<void>()
      transfers.add(gate.promise)
      activeBytes += stream.size

      try {
        await targetDumpStorage.uploadStream(`${dumpPrefix}/uploads/${key}`, stream)
      }
      finally {
        activeBytes -= stream.size
        transfers.delete(gate.promise)
        gate.resolve()
      }
    }))
    const failure = results.find(result => result.status === 'rejected')

    if (failure)
      throw failure.reason

    if (i % 300 === 0)
      log(`Copied ${Math.min(i + concurrency, files.length)}/${files.length} ${prefix} files`)

    i += concurrency
  }

  return files.map(key => `uploads/${key}`)
}

async function pruneOldDumps(targetDumpStorage: IStorageService, log: (msg: string) => void): Promise<void> {
  const dumpFolders = await targetDumpStorage.listDumpFolders('dumps')
  const completed = new Map<string, string[]>()

  for (const prefix of dumpFolders.sort()) {
    const files = await readDumpManifest(targetDumpStorage, prefix)

    if (!files)
      continue

    const kind = [mainDumpDatabase, catalogDumpDatabase].filter(key => files.includes(key)).join(',')
    const group = completed.get(kind) ?? []
    group.push(prefix)
    completed.set(kind, group)
  }

  for (const oldest of [...completed.values()].flatMap(group => group.slice(0, -10))) {
    log(`🗑️ Deleting old dump: ${oldest}`)
    await targetDumpStorage.deleteFolder(oldest)
  }
}

async function snapshotDatabases(
  dumpPrefix: string,
  runtime: Required<Pick<DumpRuntimeOptions, 'mainClient' | 'catalogDbClient' | 'databaseUrl' | 'catalogDatabaseUrl' | 'targetDumpStorage'>>,
  log: (msg: string) => void,
  priority: ReturnType<typeof dumpPriority>,
): Promise<string[]> {
  const files: string[] = []

  if (runtime.databaseUrl.startsWith('file:')) {
    await snapshotAndUploadSqlite(
      runtime.mainClient,
      `${dumpPrefix}/${mainDumpDatabase}`,
      'main DB',
      runtime.targetDumpStorage,
      log,
      priority,
    )
    files.push(mainDumpDatabase)
  }
  else {
    log('⏭️ Skipping local SQLite snapshot for main DB (remote DATABASE_URL)')
  }

  if (runtime.catalogDatabaseUrl.startsWith('file:')) {
    await snapshotAndUploadSqlite(
      runtime.catalogDbClient,
      `${dumpPrefix}/${catalogDumpDatabase}`,
      'catalog DB',
      runtime.targetDumpStorage,
      log,
      priority,
    )
    files.push(catalogDumpDatabase)
  }

  return files
}

export function executeDump(logCallback?: (msg: string) => void, options: DumpRuntimeOptions = {}) {
  return storageContext.run({ backup: true }, () => runDump(logCallback, options))
}

async function runDump(logCallback: ((msg: string) => void) | undefined, options: DumpRuntimeOptions): Promise<string> {
  const log = logCallback || ((msg: string) => logger.info(`[Dump Service] ${msg}`))
  const mainClient = options.mainClient ?? client
  const catalogDbClient = options.catalogDbClient ?? catalogClient
  const databaseUrl = options.databaseUrl ?? DATABASE_URL
  const catalogDatabaseUrl = options.catalogDatabaseUrl ?? CATALOG_DATABASE_URL
  const includeExtraMedia = options.dumpMedia ?? DUMP_MEDIA
  const sourceStorage = options.sourceStorage ?? storageService
  const targetDumpStorage = options.targetDumpStorage ?? dumpStorageService

  const priority = dumpPriority(log, options.skipDumpLog ? async () => false : undefined)
  await priority()
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dumpPrefix = `dumps/${timestamp}-v1-${crypto.randomUUID()}`

  const logEntry = options.skipDumpLog
    ? null
    : (await db.insert(schema.dumpLogs).values({
        prefix: dumpPrefix,
        status: 'in-progress',
        heartbeat: Date.now(),
      }).returning())[0]

  const heartbeat = logEntry && setInterval(() => {
    db.update(schema.dumpLogs).set({ heartbeat: Date.now() }).where(eq(schema.dumpLogs.id, logEntry.id)).catch(() => logger.warn('[Dump Service] Could not update heartbeat'))
  }, 15_000)

  try {
    log(`📦 Creating dump: ${dumpPrefix}`)
    const files = await snapshotDatabases(
      dumpPrefix,
      {
        mainClient,
        catalogDbClient,
        databaseUrl,
        catalogDatabaseUrl,
        targetDumpStorage,
      },
      log,
      priority,
    )

    // Book images extracted out of SQLite (uploads/books/*) are required to restore illustrated books intact.
    async function copyMedia() {
      const mediaPrefixes = ['books/', 'plugins/', ...(includeExtraMedia ? ['covers/', 'avatars/'] : [])]
      log(`📂 Copying media to dump (${mediaPrefixes.join(', ')})...`)

      for (const prefix of mediaPrefixes) {
        const copiedFiles = await copyPrefixToDump(
          prefix,
          dumpPrefix,
          sourceStorage,
          targetDumpStorage,
          log,
          priority,
        )

        for (const file of copiedFiles)
          files.push(file)
      }
    }

    await copyMedia()

    if (files.length === 0)
      throw new Error('No local databases or media to back up')

    await targetDumpStorage.uploadFile(`${dumpPrefix}/${dumpManifestName}`, new TextEncoder().encode(JSON.stringify({
      version: 1,
      databases: { main: databaseUrl.startsWith('file:') ? 'snapshot' : 'external', catalog: catalogDatabaseUrl.startsWith('file:') ? 'snapshot' : 'external' },
      files,
    })), 'application/json')
    log(`🎉 Dump created successfully: ${dumpPrefix}`)
    await pruneOldDumps(targetDumpStorage, log).catch(err => log(`⚠️ Could not prune old dumps: ${err}`))

    async function recordDumpSuccess() {
      if (logEntry) {
        await db.update(schema.dumpLogs)
          .set({ status: 'success', completedAt: new Date().toISOString() })
          .where(eq(schema.dumpLogs.id, logEntry.id))
      }
    }

    await recordDumpSuccess()

    return dumpPrefix
  }
  catch (error: unknown) {
    const err = error as Error
    log(`❌ Dump failed: ${err.message}`)

    async function recordDumpFailure() {
      if (logEntry) {
        await db.update(schema.dumpLogs)
          .set({ status: 'failed', error: err.message || 'Unknown error', completedAt: new Date().toISOString() })
          .where(eq(schema.dumpLogs.id, logEntry.id))
      }
    }

    await recordDumpFailure()

    throw error
  }
  finally {
    if (heartbeat)
      clearInterval(heartbeat)
  }
}
