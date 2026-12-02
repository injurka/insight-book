import type { IStorageService } from '../services/storage.service'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { CATALOG_DB_PATH, DATABASE_URL, DB_PATH } from '../config'
import {
  catalogDumpDatabase,
  dumpManifestName,
  isDumpFile,
  isVersionedDumpPrefix,
  mainDumpDatabase,
  readDumpManifest,
} from '../services/dump-manifest'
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

interface StagedDatabase {
  temporaryPath: string
  targetPath: string
}

async function stageDatabase(targetPath: string, buffer: Uint8Array): Promise<StagedDatabase> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const temporaryPath = `${targetPath}.restore-${crypto.randomUUID()}.tmp`

  try {
    await Bun.write(temporaryPath, buffer)
    const database = new Database(temporaryPath, { readonly: true })

    try {
      const row = database.query<{ integrity_check: string }, []>('PRAGMA integrity_check').get()

      if (row?.integrity_check !== 'ok')
        throw new Error(`Integrity check failed for ${targetPath}: ${row?.integrity_check ?? 'unknown'}`)
    }
    finally {
      database.close()
    }

    return { temporaryPath, targetPath }
  }
  catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {})
    throw error
  }
}

interface DumpContents {
  prefix: string
  files: string[]
}

async function selectDump(source: IStorageService, specificDump?: string, silent?: boolean): Promise<DumpContents> {
  const candidates = specificDump ? [specificDump] : (await source.listDumpFolders('dumps')).sort().reverse()

  for (const candidate of candidates) {
    const prefix = candidate.endsWith('/') ? candidate : `${candidate}/`
    const manifest = await readDumpManifest(source, prefix)

    if (!manifest && (!specificDump || isVersionedDumpPrefix(prefix)))
      continue

    const listed = new Set((await source.listFilesInFolder(prefix, { strict: true }))
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length)))

    if (manifest && manifest.every(file => listed.has(file)))
      return { prefix, files: manifest }

    // Existing backups can still be selected by name. Their original inventory is unknown.
    if (!manifest && specificDump && !listed.has(dumpManifestName)) {
      const files = [...listed].filter(isDumpFile)

      if (files.length === 0 || (DATABASE_URL.startsWith('file:') && !listed.has(mainDumpDatabase)))
        continue

      if (!silent)
        logger.warn('Restoring an explicitly selected legacy dump without a completion manifest.')

      return { prefix, files }
    }
  }

  throw new Error(specificDump
    ? `Dump is incomplete or invalid: ${specificDump}`
    : 'No complete dumps found. Select a verified legacy dump by name if needed.')
}

export async function restoreDump(options: RestoreDumpOptions = {}): Promise<RestoreDumpResult> {
  const source = options.sourceDumpStorage ?? dumpStorageService
  const target = options.targetStorage ?? storageService
  const { prefix, files } = await selectDump(source, options.specificDump, options.silent)
  const databases = new Map([
    [mainDumpDatabase, options.dbPath ?? DB_PATH],
    [catalogDumpDatabase, options.catalogDbPath ?? CATALOG_DB_PATH],
  ])
  const staged: StagedDatabase[] = []

  async function readFile(file: string) {
    const data = await source.getFile(`${prefix}${file}`)

    if (!data)
      throw new Error(`Could not read ${file} from dump ${prefix}`)

    return data
  }

  try {
    for (const [file, targetPath] of databases) {
      if (files.includes(file))
        staged.push(await stageDatabase(targetPath, (await readFile(file)).buffer))
    }

    for (const file of files) {
      if (file.startsWith('uploads/')) {
        const { buffer, contentType } = await readFile(file)
        await target.uploadFile(file.slice('uploads/'.length), buffer, contentType)
      }
    }

    // Both SQLite snapshots and the media have been verified or restored before replacing SQLite.
    for (const { targetPath, temporaryPath } of staged) {
      await rm(`${targetPath}-wal`, { force: true })
      await rm(`${targetPath}-shm`, { force: true })
      await rename(temporaryPath, targetPath)
    }
  }
  finally {
    await Promise.all(staged.map(database => rm(database.temporaryPath, { force: true })))
  }

  return { dumpPrefix: prefix, restored: files.length, failed: 0 }
}

async function main() {
  logger.info('⚠️  Stop the API before restoring. This command overwrites existing databases and uploads.')
  const specificDump = process.argv[2]
  const result = await restoreDump({ specificDump })

  logger.info(`🎉 Restored ${result.restored} file(s) from ${result.dumpPrefix}. You can now start the API.`)
}

if (import.meta.main) {
  main().catch((err) => {
    logger.error(err, '\n❌ Seed failed:')
    process.exit(1)
  })
}
