import type { IStorageService, StorageStream } from '../services/storage.service'
import { mkdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { CATALOG_DATABASE_URL, CATALOG_DB_PATH, DATABASE_URL, DB_PATH } from '../config'
import {
  catalogDumpDatabase,
  dumpManifestName,
  isDumpFile,
  isVersionedDumpPrefix,
  mainDumpDatabase,
  readDumpManifest,
} from '../services/dump-manifest'
import { dumpStorageService, storageService, writeStorageStream } from '../services/storage.service'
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
  databases: string[]
}

interface StagedDatabase {
  temporaryPath: string
  targetPath: string
}

async function stageDatabase(targetPath: string, stream: StorageStream): Promise<StagedDatabase> {
  await mkdir(path.dirname(targetPath), { recursive: true })
  const temporaryPath = `${targetPath}.restore-${crypto.randomUUID()}.tmp`

  try {
    await writeStorageStream(temporaryPath, stream)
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

async function selectDump(
  source: IStorageService,
  required: string[],
  specificDump?: string,
  silent?: boolean,
): Promise<DumpContents> {
  const candidates = specificDump ? [specificDump] : (await source.listDumpFolders('dumps')).sort().reverse()

  async function readCandidate(candidate: string) {
    const prefix = candidate.endsWith('/') ? candidate : `${candidate}/`
    const manifest = await readDumpManifest(source, prefix)

    if (!manifest && (!specificDump || isVersionedDumpPrefix(prefix)))
      return null

    const listed = new Set((await source.listFilesInFolder(prefix, { strict: true }))
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length)))

    const missing = required.filter(file => !listed.has(file) || (manifest && !manifest.includes(file)))

    if (missing.length) {
      if (specificDump)
        throw new Error(`Dump is incomplete: missing ${missing.join(', ')}`)

      return null
    }

    if (manifest && manifest.every(file => listed.has(file)))
      return { prefix, files: manifest }

    // Existing backups can still be selected by name. Their original inventory is unknown.
    if (!manifest && specificDump && !listed.has(dumpManifestName)) {
      const files = [...listed].filter(isDumpFile)

      if (files.length === 0)
        return null

      if (!silent)
        logger.warn('Restoring an explicitly selected legacy dump without a completion manifest.')

      return { prefix, files }
    }

    return null
  }

  for (const candidate of candidates) {
    const dump = await readCandidate(candidate)

    if (dump)
      return dump
  }

  throw new Error(specificDump
    ? `Dump is incomplete or invalid: ${specificDump}`
    : 'No complete dumps found. Select a verified legacy dump by name if needed.')
}

export async function restoreDump(options: RestoreDumpOptions = {}): Promise<RestoreDumpResult> {
  const source = options.sourceDumpStorage ?? dumpStorageService
  const target = options.targetStorage ?? storageService
  const databases = new Map<string, string>()

  if (options.dbPath || DATABASE_URL.startsWith('file:'))
    databases.set(mainDumpDatabase, options.dbPath ?? DB_PATH)

  if (options.catalogDbPath || CATALOG_DATABASE_URL.startsWith('file:'))
    databases.set(catalogDumpDatabase, options.catalogDbPath ?? CATALOG_DB_PATH)

  const { prefix, files } = await selectDump(
    source,
    [...databases.keys()],
    options.specificDump,
    options.silent,
  )
  const staged: StagedDatabase[] = []

  async function readFile(file: string) {
    const data = await source.openStream(`${prefix}${file}`)

    if (!data)
      throw new Error(`Could not read ${file} from dump ${prefix}`)

    return data
  }

  try {
    for (const [file, targetPath] of databases) {
      if (files.includes(file))
        staged.push(await stageDatabase(targetPath, await readFile(file)))
    }

    for (const file of files) {
      if (file.startsWith('uploads/')) {
        await target.uploadStream(file.slice('uploads/'.length), await readFile(file))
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

  return { dumpPrefix: prefix, restored: staged.length + files.filter(file => file.startsWith('uploads/')).length, failed: 0, databases: [...databases.keys()] }
}

async function main() {
  logger.info('⚠️  Stop the API before restoring. This command overwrites existing databases and uploads.')
  const specificDump = process.argv[2]
  const result = await restoreDump({ specificDump })

  for (const file of result.databases)
    logger.info(`Restored database: ${file}`)

  logger.info(`🎉 Restored ${result.restored} file(s) from ${result.dumpPrefix}. You can now start the API.`)
}

if (import.meta.main) {
  main().catch((err) => {
    logger.error(err, '\n❌ Seed failed:')
    process.exit(1)
  })
}
