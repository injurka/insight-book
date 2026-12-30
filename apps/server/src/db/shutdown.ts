import type { Client } from '@libsql/client'
import { statSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { createClient, LibsqlError } from '@libsql/client'

async function checkpoint(connection: Client, label: string) {
  const { rows } = await connection.execute('PRAGMA wal_checkpoint(TRUNCATE)')

  if (Number(rows[0]?.busy) !== 0)
    throw new Error(`SQLite WAL checkpoint did not complete for ${label}`)
}

async function switchJournal(connection: Client, label: string) {
  const journal = await connection.execute('PRAGMA journal_mode = DELETE')

  if (journal.rows[0]?.journal_mode !== 'delete')
    throw new Error(`SQLite journal mode could not switch to DELETE for ${label}`)
}

async function closePool(connection: Client, url: string, label: string) {
  try {
    if (!url.startsWith('file:') || /^file::memory:(?:\?|$)/.test(url))
      return

    await checkpoint(connection, label)

    try {
      await switchJournal(connection, label)
    }
    catch (error) {
      if (!(error instanceof LibsqlError) || error.code !== 'SQLITE_BUSY')
        throw error

      const file = (await connection.execute('PRAGMA database_list')).rows.find(row => row.name === 'main')?.file

      if (typeof file !== 'string' || !file)
        throw error

      return { file, original: statSync(file, { bigint: true }) }
    }
  }
  finally {
    connection.close()
  }
}

export async function closeDatabase(connection: Client, url: string, label: string): Promise<void> {
  const retry = await closePool(connection, url, label)

  if (!retry)
    return

  // Parallel reads leave idle libSQL handles that block DELETE. Bun releases
  // their native statements on a GC turn. Retry once with a single connection.
  await setImmediate()
  Bun.gc(true)
  await setImmediate()

  // libSQL creates missing files on open. Never retry against a missing or replaced database.
  const { file, original } = retry
  const current = statSync(file, { bigint: true })

  if (current.dev !== original.dev || current.ino !== original.ino)
    throw new Error(`SQLite file changed during shutdown for ${label}`)

  const single = createClient({ url, concurrency: 1 })

  try {
    await checkpoint(single, label)
    await switchJournal(single, label)
  }
  finally {
    single.close()
  }
}
