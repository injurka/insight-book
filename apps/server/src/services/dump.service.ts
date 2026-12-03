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
import { catalogDumpDatabase, dumpManifestName, mainDumpDatabase, readDumpManifest } from './dump-manifest'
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
    const buffer = await Bun.file(tmpPath).arrayBuffer()
    await targetDumpStorage.uploadFile(remoteKey, buffer, 'application/x-sqlite3')
    log(`✅ Uploaded ${label} snapshot (${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB)`)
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
): Promise<string[]> {
  const keys = await sourceStorage.listFilesInFolder(prefix, { strict: true })
  const uploaded: string[] = []

  for (const key of keys) {
    // S3 listings can include folder markers alongside files.
    if (key.endsWith('/'))
      continue

    const fileData = await sourceStorage.getFile(key)

    if (!fileData)
      throw new Error(`Could not read ${key} while creating dump`)

    const relativeKey = `uploads/${key}`
    await targetDumpStorage.uploadFile(`${dumpPrefix}/${relativeKey}`, fileData.buffer, fileData.contentType)
    uploaded.push(relativeKey)

    if (uploaded.length % 100 === 0)
      log(`✅ Copied ${uploaded.length} ${prefix} files`)
  }

  return uploaded
}

async function pruneOldDumps(targetDumpStorage: IStorageService, log: (msg: string) => void): Promise<void> {
  const dumpFolders = await targetDumpStorage.listDumpFolders('dumps')
  const completed: string[] = []

  for (const prefix of dumpFolders.sort()) {
    if (await readDumpManifest(targetDumpStorage, prefix))
      completed.push(prefix)
  }

  for (const oldest of completed.slice(0, -10)) {
    log(`🗑️ Deleting old dump: ${oldest}`)
    await targetDumpStorage.deleteFolder(oldest)
  }
}

async function snapshotDatabases(dumpPrefix: string, runtime: Required<Pick<DumpRuntimeOptions, 'mainClient' | 'catalogDbClient' | 'databaseUrl' | 'catalogDatabaseUrl' | 'targetDumpStorage'>>, log: (msg: string) => void): Promise<string[]> {
  const files: string[] = []

  if (runtime.databaseUrl.startsWith('file:')) {
    await snapshotAndUploadSqlite(
      runtime.mainClient,
      `${dumpPrefix}/${mainDumpDatabase}`,
      'main DB',
      runtime.targetDumpStorage,
      log,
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
    )
    files.push(catalogDumpDatabase)
  }

  return files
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
  const dumpPrefix = `dumps/${timestamp}-v1-${crypto.randomUUID()}`

  const logEntry = options.skipDumpLog
    ? null
    : (await db.insert(schema.dumpLogs).values({
        prefix: dumpPrefix,
        status: 'in-progress',
      }).returning())[0]

  try {
    log(`📦 Creating dump: ${dumpPrefix}`)
    const files = await snapshotDatabases(dumpPrefix, {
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
      const copiedFiles = await copyPrefixToDump(
        prefix,
        dumpPrefix,
        sourceStorage,
        targetDumpStorage,
        log,
      )

      for (const file of copiedFiles)
        files.push(file)
    }

    if (files.length === 0)
      throw new Error('No local databases or media to back up')

    await targetDumpStorage.uploadFile(`${dumpPrefix}/${dumpManifestName}`, new TextEncoder().encode(JSON.stringify({ version: 1, files })), 'application/json')
    log(`🎉 Dump created successfully: ${dumpPrefix}`)
    await pruneOldDumps(targetDumpStorage, log).catch(err => log(`⚠️ Could not prune old dumps: ${err}`))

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
