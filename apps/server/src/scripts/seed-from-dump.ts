import type { IStorageService } from '../services/storage.service'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { CATALOG_DB_PATH, DB_PATH } from '../config'
import { dumpStorageService, storageService } from '../services/storage.service'
import { logger } from '../utils/logger'

export interface RestoreDumpOptions {
  specificDump?: string
  dbPath?: string
  catalogDbPath?: string
  sourceDumpStorage?: IStorageService
  targetStorage?: IStorageService
  silent?: boolean
}

export interface RestoreDumpResult {
  dumpPrefix: string
  restored: number
  failed: number
}

export async function restoreSqliteAtomically(targetPath: string, buffer: Uint8Array | ArrayBuffer, label: string): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.restore-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.tmp`

  try {
    await Bun.write(tmpPath, buffer)

    const checkDb = new Database(tmpPath, { readonly: true })

    try {
      const row = checkDb.query<{ integrity_check: string }, []>('PRAGMA integrity_check').get()

      if (!row || row.integrity_check !== 'ok') {
        throw new Error(`Integrity check failed for ${label}: ${row?.integrity_check || 'unknown'}`)
      }
    }
    finally {
      checkDb.close()
    }

    await rm(`${targetPath}-wal`, { force: true }).catch(() => {})
    await rm(`${targetPath}-shm`, { force: true }).catch(() => {})
    await rename(tmpPath, targetPath)
  }
  catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}

async function resolveDumpPrefix(specificDump: string | undefined, sourceDumpStorage: IStorageService): Promise<string> {
  let dumpPrefixToUse = specificDump

  if (!dumpPrefixToUse) {
    const dumps = await sourceDumpStorage.listDumpFolders('dumps')

    if (dumps.length === 0) {
      throw new Error('No dumps found in dump storage.')
    }

    dumps.sort()
    dumpPrefixToUse = dumps[dumps.length - 1]
  }

  return dumpPrefixToUse.endsWith('/') ? dumpPrefixToUse : `${dumpPrefixToUse}/`
}

async function restoreSingleFile(relativeKey: string, s3Key: string, opts: { dbPath: string, catalogDbPath: string, sourceDumpStorage: IStorageService, targetStorage: IStorageService }): Promise<'restored' | 'failed' | 'skipped'> {
  if (relativeKey === 'db/insight-book.sqlite') {
    const fileData = await opts.sourceDumpStorage.getFile(s3Key)

    if (!fileData)
      return 'failed'

    await restoreSqliteAtomically(opts.dbPath, fileData.buffer, 'main DB')

    return 'restored'
  }

  if (relativeKey === 'db/catalog.sqlite') {
    const fileData = await opts.sourceDumpStorage.getFile(s3Key)

    if (!fileData)
      return 'failed'

    await restoreSqliteAtomically(opts.catalogDbPath, fileData.buffer, 'catalog DB')

    return 'restored'
  }

  if (relativeKey.startsWith('uploads/')) {
    const uploadRelativePath = relativeKey.substring('uploads/'.length)
    const fileData = await opts.sourceDumpStorage.getFile(s3Key)

    if (!fileData)
      return 'failed'

    await opts.targetStorage.uploadFile(uploadRelativePath, fileData.buffer, fileData.contentType)

    return 'restored'
  }

  return 'skipped'
}

export async function restoreDump(options: RestoreDumpOptions = {}): Promise<RestoreDumpResult> {
  const sourceDumpStorage = options.sourceDumpStorage ?? dumpStorageService
  const targetStorage = options.targetStorage ?? storageService
  const dbPath = options.dbPath ?? DB_PATH
  const catalogDbPath = options.catalogDbPath ?? CATALOG_DB_PATH

  const dumpPrefix = await resolveDumpPrefix(options.specificDump, sourceDumpStorage)
  const s3Keys = await sourceDumpStorage.listFilesInFolder(dumpPrefix)

  if (s3Keys.length === 0) {
    throw new Error(`No files found in dump ${dumpPrefix}`)
  }

  let restored = 0
  let failed = 0

  for (const s3Key of s3Keys) {
    const relativeKey = s3Key.substring(dumpPrefix.length)
    const outcome = await restoreSingleFile(relativeKey, s3Key, {
      dbPath,
      catalogDbPath,
      sourceDumpStorage,
      targetStorage,
    })

    if (outcome === 'restored') {
      restored++

      if (!options.silent)
        process.stdout.write(`\r✅ Progress: ${restored}/${s3Keys.length}`)
    }
    else if (outcome === 'failed') {
      failed++

      if (!options.silent)
        logger.error(`\n❌ Failed to restore: ${s3Key}`)
    }
    else if (!options.silent) {
      logger.warn(`\n⚠️  Skipping unknown file mapping: ${s3Key}`)
    }
  }

  return { dumpPrefix, restored, failed }
}

async function main() {
  logger.info('⚠️  WARNING: Restoring from a dump will overwrite current database and uploads.')
  const specificDump = process.argv[2]
  const result = await restoreDump({ specificDump })

  if (result.failed > 0) {
    logger.error(`\n❌ Seed finished with ${result.failed} failed file(s).`)
    process.exit(1)
  }

  logger.info('\n🎉 Seed completed successfully! Please restart the server if it is currently running.')
}

if (import.meta.main) {
  main().catch((err) => {
    logger.error(err, '\n❌ Seed failed:')
    process.exit(1)
  })
}
