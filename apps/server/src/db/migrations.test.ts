import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'bun:test'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import * as schema from './schema'

const MIGRATIONS_FOLDER = new URL('./migrations', import.meta.url).pathname

describe('database migrations', () => {
  it('applies all migrations cleanly from scratch on an empty SQLite database', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'ib-mig-clean-'))
    const dbFile = path.join(tmpDir, 'clean.sqlite')
    const client = createClient({ url: `file:${dbFile}` })

    try {
      const db = drizzle(client, { schema, logger: false })
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })

      const tablesRes = await client.execute(`SELECT name FROM sqlite_master WHERE type='table'`)
      const tables = new Set(tablesRes.rows.map(r => String(r.name)))

      expect(tables.has('users')).toBe(true)
      expect(tables.has('books')).toBe(true)
      expect(tables.has('book_pages')).toBe(true)
      expect(tables.has('tts_cache')).toBe(true)
      expect(tables.has('highlights')).toBe(true)
      expect(tables.has('user_dictionary')).toBe(true)
      expect(tables.has('idempotency_keys')).toBe(true)

      const ttsCols = await client.execute('PRAGMA table_info(tts_cache)')
      const colNames = ttsCols.rows.map(r => String(r.name))
      expect(colNames).toContain('audioBlob')
      expect(colNames).not.toContain('audioBase64')

      const integrity = await client.execute('PRAGMA integrity_check')
      expect(String(integrity.rows[0]?.integrity_check)).toBe('ok')
    }
    finally {
      client.close()
      await rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('upgrades a database containing pre-0032 tts_cache rows (audioBase64 -> audioBlob) cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'ib-mig-upgrade-'))
    const dbFile = path.join(tmpDir, 'upgrade.sqlite')
    const client = createClient({ url: `file:${dbFile}` })

    try {
      // Seed legacy tts_cache table matching migration 0000 with an existing row
      await client.execute(`
        CREATE TABLE IF NOT EXISTS tts_cache (
          textHash text PRIMARY KEY NOT NULL,
          text text NOT NULL,
          audioBase64 text NOT NULL,
          createdAt text DEFAULT (datetime('now')) NOT NULL
        )
      `)
      await client.execute({
        sql: `INSERT INTO tts_cache (textHash, text, audioBase64) VALUES (?, ?, ?)`,
        args: ['legacy-hash-1', 'hello', 'SGVsbG8='],
      })

      const db = drizzle(client, { schema, logger: false })
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })

      const rows = await client.execute(`SELECT textHash, text, audioBlob FROM tts_cache WHERE textHash = 'legacy-hash-1'`)
      expect(rows.rows).toHaveLength(1)
      expect(String(rows.rows[0]?.text)).toBe('hello')
      expect(rows.rows[0]?.audioBlob).toBeTruthy()
    }
    finally {
      client.close()
      await rm(tmpDir, { recursive: true, force: true })
    }
  })
})
