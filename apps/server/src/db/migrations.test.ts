import { cp, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import * as schema from './schema'

const MIGRATIONS_FOLDER = new URL('./migrations', import.meta.url).pathname

describe('database migrations', () => {
  it('keeps the latest Drizzle snapshot in sync with the migration journal and schema', async () => {
    const meta = path.join(MIGRATIONS_FOLDER, 'meta')
    const journal = await Bun.file(path.join(meta, '_journal.json')).json() as { entries: { tag: string }[] }
    const prefix = journal.entries.at(-1)!.tag.split('_')[0]
    const latest = Bun.file(path.join(meta, `${prefix}_snapshot.json`))
    expect(await latest.exists()).toBe(true)
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'insight-schema-'))

    try {
      await cp(MIGRATIONS_FOLDER, tmp, { recursive: true })
      const cwd = path.resolve(MIGRATIONS_FOLDER, '../../..')
      const generate = Bun.spawn({
        cmd: ['bunx', '--bun', '--no-install', 'drizzle-kit', 'generate', '--dialect=sqlite', '--schema=src/db/schema.ts', `--out=${path.relative(cwd, tmp)}`],
        cwd,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [code, output, errors] = await Promise.all([generate.exited, new Response(generate.stdout).text(), new Response(generate.stderr).text()])
      expect(code, errors).toBe(0)
      expect(output + errors).toContain('No schema changes')
      expect(await Bun.file(path.join(tmp, 'meta/_journal.json')).json()).toEqual(journal)
    }
    finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })

  it('keeps only owner-scoped creation IDs across highlight migration and deletion', async () => {
    const client = createClient({ url: ':memory:' })

    try {
      await client.executeMultiple(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE users (id INTEGER PRIMARY KEY);
        INSERT INTO users VALUES (1), (2);
        CREATE TABLE highlights (id INTEGER PRIMARY KEY, userId INTEGER);
        INSERT INTO highlights VALUES (4, 1);
        CREATE TABLE idempotency_keys (user_id INTEGER, key TEXT, method TEXT, path TEXT, response_json TEXT);
        INSERT INTO idempotency_keys VALUES
          (1, 'same', 'POST', '/api/highlights', '{"id":4,"text":"private"}'),
          (2, 'same', 'POST', '/api/highlights', '{"id":4}'),
          (1, 'old', 'POST', '/api/highlights', '{"id":5}'),
          (1, 'other', 'POST', '/api/dictionary', '{}');
      `)
      await client.executeMultiple(await Bun.file(new URL('./migrations/0060_highlight_creations.sql', import.meta.url)).text())
      const rows = async () => (await client.execute('SELECT * FROM highlight_creations ORDER BY user_id, key')).rows
      expect(await rows()).toMatchObject([
        { user_id: 1, key: 'old', highlight_id: null },
        { user_id: 1, key: 'same', highlight_id: 4 },
        { user_id: 2, key: 'same', highlight_id: null },
      ])
      await client.executeMultiple('DELETE FROM highlights; DELETE FROM users WHERE id = 2;')
      expect(await rows()).toMatchObject([{ highlight_id: null }, { highlight_id: null }])
    }
    finally {
      client.close()
    }
  })

  it('starts existing and new books at revision zero without changing visibility', async () => {
    const client = createClient({ url: ':memory:' })

    try {
      await client.executeMultiple(`
        CREATE TABLE books (id INTEGER PRIMARY KEY, publicStatus TEXT NOT NULL, isPublic INTEGER NOT NULL);
        INSERT INTO books VALUES (1, 'pending', 0), (2, 'public', 1);
      `)
      await client.executeMultiple(await Bun.file(new URL('./migrations/0059_book_review_revision.sql', import.meta.url)).text())
      await client.execute({ sql: 'INSERT INTO books (id, publicStatus, isPublic) VALUES (?, ?, ?)', args: [3, 'private', 0] })
      const { rows } = await client.execute('SELECT * FROM books ORDER BY id')
      expect(rows).toMatchObject([
        { publicStatus: 'pending', isPublic: 0, reviewRevision: 0 },
        { publicStatus: 'public', isPublic: 1, reviewRevision: 0 },
        { publicStatus: 'private', isPublic: 0, reviewRevision: 0 },
      ])
    }
    finally {
      client.close()
    }
  })

  it('preserves manga timing history in the shared import report', async () => {
    const client = createClient({ url: ':memory:' })

    try {
      const load = (name: string) => Bun.file(new URL(`./migrations/${name}.sql`, import.meta.url)).text()
      await client.executeMultiple(await load('0056_manga_diagnostics'))
      const legacy = sqliteTable('manga_diagnostics', {
        id: text('id'),
        stage: text('stage'),
        storage: text('storage'),
        updated: integer('updated'),
        archiveMs: integer('archiveMs'),
      })
      await drizzle(client).insert(legacy).values({
        id: 'old',
        stage: 'done',
        storage: 'local',
        updated: 123,
        archiveMs: 42,
      })
      await client.executeMultiple(await load('0057_import_diagnostics'))
      const db = drizzle(client, { schema })
      const row = await db.query.importDiagnostics.findFirst()
      expect(row).toMatchObject({
        id: 'old',
        kind: 'manga',
        stage: 'done',
        parseMs: 42,
        writeErrors: null,
      })
    }
    finally {
      client.close()
    }
  })

  it('keeps existing word encounters and cascades only the deleted book after migration 0047', async () => {
    const client = createClient({ url: ':memory:' })

    try {
      await client.execute('PRAGMA foreign_keys = OFF')
      await client.executeMultiple(`
        CREATE TABLE users (id INTEGER PRIMARY KEY);
        CREATE TABLE user_dictionary (id INTEGER PRIMARY KEY);
        CREATE TABLE books (id INTEGER PRIMARY KEY);
        CREATE TABLE word_encounters (
          id INTEGER PRIMARY KEY, userId INTEGER, wordId INTEGER,
          bookId INTEGER REFERENCES books(id) ON DELETE SET NULL, sentence TEXT, createdAt TEXT
        );
        INSERT INTO users VALUES (1);
        INSERT INTO user_dictionary VALUES (1);
        INSERT INTO books VALUES (10), (11);
        INSERT INTO word_encounters VALUES
          (1, 1, 1, 10, 'Shared passage', '2026-12-01'),
          (2, 1, 1, NULL, 'Unlinked passage', '2026-12-01'),
          (3, 1, 1, 99, 'Orphaned passage', '2026-12-01');
      `)
      await client.execute('PRAGMA foreign_keys = ON')
      const migration = await Bun.file(new URL('./migrations/0047_word_encounter_book_cascade.sql', import.meta.url)).text()
      await client.executeMultiple(migration)
      await client.executeMultiple(`
        INSERT OR IGNORE INTO word_encounters (userId, wordId, bookId, sentence) VALUES
          (1, 1, 11, 'Shared passage'),
          (1, 1, 11, 'Shared passage'),
          (1, 1, NULL, 'Unlinked passage');
        DELETE FROM books WHERE id = 10;
      `)

      const { rows } = await client.execute('SELECT bookId, sentence FROM word_encounters ORDER BY id')
      expect(rows.map(row => ({ bookId: row.bookId, sentence: row.sentence }))).toEqual([
        { bookId: null, sentence: 'Unlinked passage' },
        { bookId: 11, sentence: 'Shared passage' },
      ])
      expect((await client.execute('PRAGMA foreign_key_check')).rows).toEqual([])
    }
    finally {
      client.close()
    }
  })

  it('upgrades 0049 token usage without losing historical data or merging providers', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'ib-admin-migrate-'))
    const client = createClient({ url: `file:${path.join(tmp, 'upgrade.sqlite')}` })

    try {
      const db = drizzle(client, { schema })
      const journal = await Bun.file(path.join(MIGRATIONS_FOLDER, 'meta/_journal.json')).json() as { entries: { tag: string, idx: number }[] }
      journal.entries = journal.entries.filter(e => e.idx < 50)
      await Bun.write(path.join(tmp, 'meta/_journal.json'), JSON.stringify(journal))

      for (const entry of journal.entries) {
        const name = `${entry.tag}.sql`
        await Bun.write(path.join(tmp, name), Bun.file(path.join(MIGRATIONS_FOLDER, name)))
      }

      await migrate(db, { migrationsFolder: tmp })
      await db.insert(schema.users).values({ id: 1, username: 'historical', passwordHash: 'unused' })
      await db.run(sql`INSERT INTO token_usage(userId,date,action,model,inputTokens) VALUES(1,'2026-12-01','chat','demo',75)`)
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
      await db.insert(schema.tokenUsage).values({
        userId: 1,
        date: '2026-12-01',
        action: 'chat',
        model: 'demo',
        inputTokens: 10,
        provider: 'test',
      })
      expect(await db.select().from(schema.tokenUsage).orderBy(schema.tokenUsage.id)).toMatchObject([
        { provider: 'unknown', calls: 0, inputTokens: 75 },
        { provider: 'test', inputTokens: 10 },
      ])
      expect(await db.select().from(schema.adminAudit)).toEqual([])
      expect(await db.select().from(schema.aiMetrics)).toEqual([])
    }
    finally {
      client.close()
      await rm(tmp, { recursive: true, force: true })
    }
  })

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
      expect(tables.has('highlight_creations')).toBe(true)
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

  it('applies migration 0043 cleanly on dirty nlp_cache and duplicate user_quiz_progress rows', async () => {
    const memClient = createClient({ url: ':memory:' })

    try {
      await memClient.execute('PRAGMA foreign_keys = ON')
      await memClient.batch([
        `CREATE TABLE users (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, username text NOT NULL)`,
        `CREATE TABLE books (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL REFERENCES users(id) ON DELETE cascade, isPublic integer DEFAULT 0 NOT NULL, createdAt text DEFAULT (datetime('now')) NOT NULL)`,
        `CREATE TABLE nlp_cache (bookId integer NOT NULL, pageNum integer NOT NULL, data blob NOT NULL)`,
        `CREATE TABLE user_quiz_progress (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL REFERENCES users(id) ON DELETE cascade, language text NOT NULL, levelValue text NOT NULL, bestScore integer DEFAULT 0 NOT NULL, stars integer DEFAULT 0 NOT NULL, unlocked integer DEFAULT 0 NOT NULL, updatedAt text DEFAULT (datetime('now')) NOT NULL)`,
        `CREATE TABLE email_confirmations (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, email text NOT NULL, code text NOT NULL, createdAt text DEFAULT (datetime('now')) NOT NULL)`,
        `CREATE TABLE llm_logs (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL, createdAt text DEFAULT (datetime('now')) NOT NULL)`,
        `CREATE TABLE reading_progress (bookId integer NOT NULL, userId integer NOT NULL, updatedAt text DEFAULT (datetime('now')) NOT NULL, PRIMARY KEY(bookId, userId))`,
        `CREATE TABLE book_llm_cache (bookId integer NOT NULL, sentenceHash text NOT NULL, PRIMARY KEY(bookId, sentenceHash))`,
        `CREATE TABLE dict_decks (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL, targetLanguage text NOT NULL)`,
        `CREATE TABLE user_dictionary (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL, due text NOT NULL, state integer NOT NULL)`,
        `CREATE TABLE word_to_deck (wordId integer NOT NULL, deckId integer NOT NULL, PRIMARY KEY(wordId, deckId))`,
        `CREATE TABLE highlights (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, userId integer NOT NULL, bookId integer NOT NULL)`,
        `CREATE TABLE pregenerated_questions (id integer PRIMARY KEY AUTOINCREMENT NOT NULL)`,
      ])

      await memClient.execute(`INSERT INTO users (id, username) VALUES (1, 'alice')`)
      await memClient.execute(`INSERT INTO books (id, userId) VALUES (10, 1)`)

      // Duplicate + orphaned nlp_cache rows
      await memClient.execute({ sql: `INSERT INTO nlp_cache (bookId, pageNum, data) VALUES (?, ?, ?)`, args: [10, 1, new Uint8Array([1])] })
      await memClient.execute({ sql: `INSERT INTO nlp_cache (bookId, pageNum, data) VALUES (?, ?, ?)`, args: [10, 1, new Uint8Array([2])] })
      await memClient.execute({ sql: `INSERT INTO nlp_cache (bookId, pageNum, data) VALUES (?, ?, ?)`, args: [999, 1, new Uint8Array([9])] })

      // Duplicate user_quiz_progress rows (keep bestScore=95 over bestScore=40)
      await memClient.execute(`INSERT INTO user_quiz_progress (userId, language, levelValue, bestScore, stars, unlocked) VALUES (1, 'en', 'A1', 40, 0, 1)`)
      await memClient.execute(`INSERT INTO user_quiz_progress (userId, language, levelValue, bestScore, stars, unlocked) VALUES (1, 'en', 'A1', 95, 2, 1)`)

      const migrationSql = await Bun.file(new URL('./migrations/0043_stage2_indexes_and_nlp_pk.sql', import.meta.url)).text()
      const statements = migrationSql
        .split('--> statement-breakpoint')
        .map(s => s.trim())
        .filter(Boolean)

      for (const stmt of statements) {
        await memClient.execute(stmt)
      }

      const nlpRows = await memClient.execute('SELECT bookId, pageNum, data FROM nlp_cache')
      expect(nlpRows.rows).toHaveLength(1)
      expect(nlpRows.rows[0].bookId).toBe(10)
      expect(Array.from(new Uint8Array(nlpRows.rows[0].data as ArrayBuffer))).toEqual([2])

      const quizRows = await memClient.execute('SELECT bestScore, stars FROM user_quiz_progress')
      expect(quizRows.rows).toHaveLength(1)
      expect(quizRows.rows[0].bestScore).toBe(95)

      // Deleting book cascades to nlp_cache
      await memClient.execute('DELETE FROM books WHERE id = 10')
      const nlpAfterDelete = await memClient.execute('SELECT count(*) as cnt FROM nlp_cache')
      expect(Number(nlpAfterDelete.rows[0].cnt)).toBe(0)

      // Unused table dropped
      const pregen = await memClient.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name='pregenerated_questions'`)
      expect(pregen.rows).toHaveLength(0)

      // VACUUM INTO works cleanly
      const snapTmp = path.join(os.tmpdir(), `migration-0043-vacuum-${crypto.randomUUID()}.sqlite`)

      try {
        await memClient.execute({ sql: 'VACUUM INTO ?', args: [snapTmp] })
        expect(await Bun.file(snapTmp).exists()).toBe(true)
      }
      finally {
        await rm(snapTmp, { force: true })
      }
    }
    finally {
      memClient.close()
    }
  })
})
