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
): Promise<void> {
  const tmpPath = path.join(os.tmpdir(), `insight-book-dump-${crypto.randomUUID()}.sqlite`)

  try {
    log(`🗄️ Creating atomic SQLite snapshot for ${label} via VACUUM INTO...`)
    await dbClient.execute({ sql: 'VACUUM INTO ?', args: [tmpPath] })
    const snapshotFile = Bun.file(tmpPath)

    if (await snapshotFile.exists()) {
      const buffer = await snapshotFile.arrayBuffer()
      await targetDumpStorage.uploadFile(remoteKey, buffer, 'application/x-sqlite3')
      log(`✅ Uploaded ${label} snapshot (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB)`)
    }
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
): Promise<number> {
  const keys = await sourceStorage.listFilesInFolder(prefix)
  let uploaded = 0

  for (const key of keys) {
    const fileData = await sourceStorage.getFile(key)

    if (fileData) {
      await targetDumpStorage.uploadFile(`${dumpPrefix}/uploads/${key}`, fileData.buffer, fileData.contentType)
      uploaded++

      if (uploaded % 100 === 0)
        log(`✅ Copied ${uploaded} ${prefix} files`)
    }
  }

  return uploaded
}

async function pruneOldDumps(targetDumpStorage: IStorageService, log: (msg: string) => void): Promise<void> {
  const dumpFolders = await targetDumpStorage.listDumpFolders('dumps')
  dumpFolders.sort()

  while (dumpFolders.length > 10) {
    const oldest = dumpFolders.shift()

    if (oldest) {
      log(`🗑️ Deleting old dump: ${oldest}`)
      await targetDumpStorage.deleteFolder(oldest)
    }
  }
}

async function snapshotDatabases(dumpPrefix: string, runtime: Required<Pick<DumpRuntimeOptions, 'mainClient' | 'catalogDbClient' | 'databaseUrl' | 'catalogDatabaseUrl' | 'targetDumpStorage'>>, log: (msg: string) => void): Promise<void> {
  if (runtime.databaseUrl.startsWith('file:')) {
    await snapshotAndUploadSqlite(
      runtime.mainClient,
      `${dumpPrefix}/db/insight-book.sqlite`,
      'main DB',
      runtime.targetDumpStorage,
      log,
    )
  }
  else {
    log('⏭️ Skipping local SQLite snapshot for main DB (remote DATABASE_URL)')
  }

  if (runtime.catalogDatabaseUrl.startsWith('file:')) {
    try {
      await snapshotAndUploadSqlite(
        runtime.catalogDbClient,
        `${dumpPrefix}/db/catalog.sqlite`,
        'catalog DB',
        runtime.targetDumpStorage,
        log,
      )
    }
    catch (err) {
      log(`⚠️ Skipping catalog DB snapshot: ${(err as Error).message}`)
    }
  }
}

export async function executeDump(logCallback?: (msg: string) => void, options: DumpRuntimeOptions = {}): Promise<string> {
  const log = logCallback || ((msg: string) => logger.info(`[Dump Service] ${msg}`))
  const mainClient = options.mainClient ?? client
  const catalogDbClient = options.catalogDbClient ?? catalogClient
  const databaseUrl = options.databaseUrl ?? DATABASE_URL
  const catalogDatabaseUrl = options.catalogDatabaseUrl ?? CATALOG_DATABASE_URL
  const includeExtraMedia = options.dumpMedia ?? DUMP_MEDIA
  const sourceStorage = options.sourceStorage ?? storageService
  const targetDumpStorage = options.targetDumpStorage ?? dumpStorageService

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dumpPrefix = `dumps/${timestamp}`

  const logEntry = options.skipDumpLog
    ? null
    : (await db.insert(schema.dumpLogs).values({
        prefix: dumpPrefix,
        status: 'in-progress',
      }).returning())[0]

  try {
    log(`📦 Creating dump: ${dumpPrefix}`)
    await snapshotDatabases(dumpPrefix, {
      mainClient,
      catalogDbClient,
      databaseUrl,
      catalogDatabaseUrl,
      targetDumpStorage,
    }, log)

    // Book images extracted out of SQLite (uploads/books/*) are required to restore illustrated books intact.
    const mediaPrefixes = includeExtraMedia ? ['books/', 'covers/', 'avatars/'] : ['books/']
    log(`📂 Copying media to dump (${mediaPrefixes.join(', ')})...`)

    for (const prefix of mediaPrefixes) {
      await copyPrefixToDump(
        prefix,
        dumpPrefix,
        sourceStorage,
        targetDumpStorage,
        log,
      )
    }

    log(`🎉 Dump created successfully: ${dumpPrefix}`)
    await pruneOldDumps(targetDumpStorage, log)

    if (logEntry) {
      await db.update(schema.dumpLogs)
        .set({ status: 'success', completedAt: new Date().toISOString() })
        .where(eq(schema.dumpLogs.id, logEntry.id))
    }

    return dumpPrefix
  }
  catch (error: unknown) {
    const err = error as Error
    log(`❌ Dump failed: ${err.message}`)

    if (logEntry) {
      await db.update(schema.dumpLogs)
        .set({ status: 'failed', error: err.message || 'Unknown error', completedAt: new Date().toISOString() })
        .where(eq(schema.dumpLogs.id, logEntry.id))
    }

    throw error
  }
}
