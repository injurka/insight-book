import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { CATALOG_DB_PATH, DB_PATH } from '../config'
import { dumpStorageService, storageService } from '../services/storage.service'
import { logger } from '../utils/logger'

const args = process.argv.slice(2)
const specificDump = args[0] // Например: dumps/2026-06-02T12-00-00/

async function restoreSqliteAtomically(targetPath: string, buffer: Uint8Array | ArrayBuffer, label: string): Promise<void> {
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

async function main() {
  logger.info('⚠️  WARNING: Restoring from a dump will overwrite current database and uploads.')

  let dumpPrefixToUse = specificDump

  if (!dumpPrefixToUse) {
    logger.info('🔍 No specific dump provided. Finding the latest one...')
    const dumps = await dumpStorageService.listDumpFolders('dumps')

    if (dumps.length === 0) {
      logger.error('❌ No dumps found in dump storage.')
      process.exit(1)
    }

    // Сортируем по имени (т.к. у нас формат ISO 8601, сортировка по алфавиту работает идеально)
    dumps.sort()
    dumpPrefixToUse = dumps[dumps.length - 1]
  }

  // Убеждаемся, что префикс заканчивается на /
  if (!dumpPrefixToUse.endsWith('/')) {
    dumpPrefixToUse += '/'
  }

  logger.info(`📦 Using dump: ${dumpPrefixToUse}`)

  const s3Keys = await dumpStorageService.listFilesInFolder(dumpPrefixToUse)

  if (s3Keys.length === 0) {
    logger.error('❌ No files found in this dump.')
    process.exit(1)
  }

  logger.info(`📥 Restoring ${s3Keys.length} files...`)

  let restored = 0
  let failed = 0

  for (const s3Key of s3Keys) {
    // Убираем префикс дампа (dumps/YYYY-MM-DD/), чтобы получить относительный путь (db/... или uploads/...)
    const relativeKey = s3Key.substring(dumpPrefixToUse.length)

    if (relativeKey === 'db/insight-book.sqlite') {
      const fileData = await dumpStorageService.getFile(s3Key)

      if (fileData) {
        await restoreSqliteAtomically(DB_PATH, fileData.buffer, 'main DB')
        restored++
        process.stdout.write(`\r✅ Progress: ${restored}/${s3Keys.length}`)
      }
      else {
        failed++
        logger.error(`\n❌ Failed to download DB: ${s3Key}`)
      }
    }
    else if (relativeKey === 'db/catalog.sqlite') {
      const fileData = await dumpStorageService.getFile(s3Key)

      if (fileData) {
        await restoreSqliteAtomically(CATALOG_DB_PATH, fileData.buffer, 'catalog DB')
        restored++
        process.stdout.write(`\r✅ Progress: ${restored}/${s3Keys.length}`)
      }
      else {
        failed++
        logger.error(`\n❌ Failed to download catalog DB: ${s3Key}`)
      }
    }
    else if (relativeKey.startsWith('uploads/')) {
      const uploadRelativePath = relativeKey.substring('uploads/'.length)
      const fileData = await dumpStorageService.getFile(s3Key)

      if (fileData) {
        await storageService.uploadFile(uploadRelativePath, fileData.buffer, fileData.contentType)
        restored++
        process.stdout.write(`\r✅ Progress: ${restored}/${s3Keys.length}`)
      }
      else {
        failed++
        logger.error(`\n❌ Failed to download: ${s3Key}`)
      }
    }
    else {
      logger.warn(`\n⚠️  Skipping unknown file mapping: ${s3Key}`)
    }
  }

  if (failed > 0) {
    logger.error(`\n❌ Seed finished with ${failed} failed file(s).`)
    process.exit(1)
  }

  logger.info('\n🎉 Seed completed successfully! Please restart the server if it is currently running.')
}

main().catch((err) => {
  logger.error(err, '\n❌ Seed failed:')
  process.exit(1)
})
