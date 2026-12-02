import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it, spyOn } from 'bun:test'
import sharp from 'sharp'
import { app } from '../index'
import {
  deriveBookAssetDir,
  extractDataUriImagesFromPages,
  getBookAssetFolder,
  rewriteBookAssetPlaceholders,
  signBookAssetsInHtml,
  signBookAssetUrl,
  verifyBookAssetSignature,
} from '../services/book-parsers/book-asset.utils'
import { parseSqliteUtcTimestamp } from '../services/scheduler.service'
import { storageService } from '../services/storage.service'
import { getAiConfig, invalidateAiConfigCache } from './ai-config'
import { handleElysiaError } from './errors'
import { logger } from './logger'
import { normalizeMetricRoute, recordAiMetric, recordHttpMetric, renderPrometheusMetrics } from './metrics'

describe('Stage 2: Healthchecks, Metrics, and 5xx Error Logging', () => {
  it('returns 200 on /health, /health/live, and /health/ready without auth leaking', async () => {
    const [healthRes, liveRes, readyRes] = await Promise.all([
      app.handle(new Request('http://localhost/health')),
      app.handle(new Request('http://localhost/health/live')),
      app.handle(new Request('http://localhost/health/ready')),
    ])

    expect(healthRes.status).toBe(200)
    expect((await healthRes.json() as { status: string }).status).toBe('ok')

    expect(liveRes.status).toBe(200)
    expect((await liveRes.json() as { status: string }).status).toBe('ok')

    expect(readyRes.status).toBe(200)
    expect(await readyRes.json()).toEqual({ status: 'ok', db: 'ok', catalogDb: 'ok' })
  })

  it('requires auth on /api/nlp/tokenize', async () => {
    const res = await app.handle(new Request('http://localhost/api/nlp/tokenize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello world', language: 'en' }),
    }))

    expect(res.status).toBe(401)
  })

  it('normalizes high-cardinality routes and renders Prometheus metrics', () => {
    expect(normalizeMetricRoute('/api/books/42/page/7')).toBe('/api/books/:id/page/:id')
    expect(normalizeMetricRoute('/api/books/42/assets/0123456789abcdef.webp')).toBe('/api/books/:id/assets/:file')
    expect(normalizeMetricRoute('/api/uploads/covers/abc_cover.webp')).toBe('/api/uploads/covers/:file')
    expect(normalizeMetricRoute('/api/catalog/plugins/files/my-plugin/1.0.0/remoteEntry.js')).toBe('/api/catalog/plugins/files/*')

    recordHttpMetric(
      'GET',
      '/api/books/12/info',
      200,
      14.2,
    )
    recordAiMetric('llm', 'test-model', 'ok')

    const text = renderPrometheusMetrics()
    expect(text).toContain('process_uptime_seconds')
    expect(text).toContain('http_requests_total{method="GET",route="/api/books/:id/info",status_class="2xx"}')
    expect(text).toContain('ai_requests_total{kind="llm",model="test-model",status="ok"}')
  })

  it('logs 5xx unhandled errors with error stack and context in handleElysiaError', () => {
    const errSpy = spyOn(logger, 'error').mockImplementation(() => {})

    try {
      const set: { status?: number | string } = {}
      const boom = new Error('Unexpected DB failure')
      const req = new Request('http://localhost/api/books/1/info', { method: 'GET' })
      const processed = handleElysiaError({ error: boom, set, request: req })

      expect(set.status).toBe(500)
      expect(processed.status).toBe(500)
      expect(errSpy).toHaveBeenCalled()
    }
    finally {
      errSpy.mockRestore()
    }
  })
})

describe('Stage 2: Book Image Asset Extraction & HMAC Signed URLs', () => {
  it('derives non-colliding asset directories and safe folders', () => {
    expect(deriveBookAssetDir('/uploads/books/abc-123.epub')).toEqual({
      assetDir: '/uploads/books/abc-123',
      folderName: 'abc-123',
    })
    expect(deriveBookAssetDir('/uploads/books/abc-123')).toEqual({
      assetDir: '/uploads/books/abc-123_assets',
      folderName: 'abc-123_assets',
    })
    expect(getBookAssetFolder({ id: 7, filePath: '/uploads/books/abc-123' })).toBe('abc-123')
    expect(getBookAssetFolder({ id: 7, filePath: '' })).toBe('book-7')
  })

  it('signs and verifies book asset URLs while preventing cross-book signing', () => {
    const now = 1_800_000_000
    const signed = signBookAssetUrl(
      42,
      '0123456789abcdef.webp',
      3600,
      now,
    )
    const parsedUrl = new URL(signed, 'http://localhost')
    const exp = parsedUrl.searchParams.get('exp') || undefined
    const sig = parsedUrl.searchParams.get('sig') || undefined

    expect(verifyBookAssetSignature(
      42,
      '0123456789abcdef.webp',
      exp,
      sig,
      now + 100,
    )).toBe(true)
    expect(verifyBookAssetSignature(
      42,
      '0123456789abcdef.webp',
      exp,
      sig,
      now + 3601,
    )).toBe(false)
    expect(verifyBookAssetSignature(
      99,
      '0123456789abcdef.webp',
      exp,
      sig,
      now + 100,
    )).toBe(false)
    expect(verifyBookAssetSignature(
      42,
      'fedcba9876543210.webp',
      exp,
      sig,
      now + 100,
    )).toBe(false)

    const html = `<p><img src="/api/books/42/assets/0123456789abcdef.webp" /><img src="/api/books/99/assets/0123456789abcdef.webp" /></p>`
    const signedHtml = signBookAssetsInHtml(
      html,
      42,
      3600,
      now,
    )

    expect(signedHtml).toContain('/api/books/42/assets/0123456789abcdef.webp?exp=')
    // Must NOT sign references to another book's private assets
    expect(signedHtml).toContain('src="/api/books/99/assets/0123456789abcdef.webp"')
  })

  it('extracts base64 data:image URIs into WebP storage assets and deduplicates repeats', async () => {
    const pngBuffer = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 120, g: 180, b: 240 } },
    }).png().toBuffer()
    const dataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`
    const uploadedKeys: string[] = []

    const uploadSpy = spyOn(storageService, 'uploadFile').mockImplementation(async (key) => {
      uploadedKeys.push(key)

      return `/api/uploads/${key}`
    })

    try {
      const pages = [
        `<p>First <img src="${dataUri}" /></p>`,
        `<p>Duplicate <img src="${dataUri}" /></p>`,
      ]
      const { pages: extracted, extractedCount } = await extractDataUriImagesFromPages(pages, 'book-folder-1')
      expect(extractedCount).toBe(1)
      expect(uploadedKeys).toHaveLength(1)
      expect(uploadedKeys[0]).toMatch(/^books\/book-folder-1\/images\/[a-f0-9]{16}\.webp$/)

      const rewritten = rewriteBookAssetPlaceholders(extracted, 55)
      expect(rewritten[0]).toMatch(/\/api\/books\/55\/assets\/[a-f0-9]{16}\.webp/)
      expect(rewritten[0]).not.toContain('data:image/')
      expect(rewritten[1]).not.toContain('data:image/')
    }
    finally {
      uploadSpy.mockRestore()
    }
  })
})

describe('Stage 2: AI Config Cache, UTC Scheduler Parsing, and Migration 0043', () => {
  it('parses SQLite datetime strings strictly as UTC', () => {
    expect(parseSqliteUtcTimestamp('2026-11-25 14:30:00')).toBe(Date.parse('2026-11-25T14:30:00Z'))
    expect(parseSqliteUtcTimestamp('2026-11-25T14:30:00.000Z')).toBe(Date.parse('2026-11-25T14:30:00.000Z'))
  })

  it('caches ai-config.json in memory and reloads when invalidated after file update', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ai-config-test-'))
    const cfgPath = path.join(tmpDir, 'ai-config.json')

    try {
      writeFileSync(cfgPath, JSON.stringify({ llm: { model: 'model-v1' } }))
      invalidateAiConfigCache()
      expect(getAiConfig(cfgPath).llm.model).toBe('model-v1')

      // Immediate update within 5s stat window returns cached value
      writeFileSync(cfgPath, JSON.stringify({ llm: { model: 'model-v2' } }))
      const future = new Date(Date.now() + 10_000)
      utimesSync(cfgPath, future, future)
      expect(getAiConfig(cfgPath).llm.model).toBe('model-v1')

      // After invalidation, picks up updated file
      invalidateAiConfigCache()
      expect(getAiConfig(cfgPath).llm.model).toBe('model-v2')
    }
    finally {
      invalidateAiConfigCache()
      rmSync(tmpDir, { recursive: true, force: true })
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

      const migrationSql = await Bun.file(new URL('../db/migrations/0043_stage2_indexes_and_nlp_pk.sql', import.meta.url)).text()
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
      const snapTmp = path.join(os.tmpdir(), `stage2-vacuum-test-${crypto.randomUUID()}.sqlite`)

      try {
        await memClient.execute({ sql: 'VACUUM INTO ?', args: [snapTmp] })
        expect(await Bun.file(snapTmp).exists()).toBe(true)
      }
      finally {
        rmSync(snapTmp, { force: true })
      }
    }
    finally {
      memClient.close()
    }
  })
})
