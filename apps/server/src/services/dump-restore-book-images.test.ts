import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it } from 'bun:test'
import { restoreDump } from '../scripts/seed-from-dump'
import { executeDump } from './dump.service'
import { LocalStorageService } from './storage.service'

describe('dump and restore of illustrated books', () => {
  it('preserves extracted book images (uploads/books/*) alongside SQLite even when dumpMedia is false', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'ib-dump-restore-'))
    const dbPath = path.join(tmpDir, 'db', 'insight-book.sqlite')
    const catalogDbPath = path.join(tmpDir, 'db', 'catalog.sqlite')
    const uploadsDir = path.join(tmpDir, 'uploads')
    const dumpsDir = path.join(tmpDir, 'dumps')

    await Bun.write(path.join(tmpDir, 'db', '.keep'), '')
    const mainClient = createClient({ url: `file:${dbPath}` })
    const catalogClient = createClient({ url: `file:${catalogDbPath}` })
    const sourceStorage = new LocalStorageService(uploadsDir)
    const dumpStorage = new LocalStorageService(dumpsDir)

    try {
      await mainClient.execute(`
        CREATE TABLE books (
          id integer PRIMARY KEY,
          title text NOT NULL
        )
      `)
      await mainClient.execute(`
        CREATE TABLE book_pages (
          bookId integer NOT NULL,
          pageNum integer NOT NULL,
          content text NOT NULL
        )
      `)
      await mainClient.execute({
        sql: 'INSERT INTO books (id, title) VALUES (?, ?)',
        args: [42, 'Illustrated Test Book'],
      })
      await mainClient.execute({
        sql: 'INSERT INTO book_pages (bookId, pageNum, content) VALUES (?, ?, ?)',
        args: [42, 1, '<p>Chapter 1</p><img src="/api/books/42/assets/illustration.webp" />'],
      })
      await catalogClient.execute('CREATE TABLE official_decks (id integer PRIMARY KEY)')

      const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50])
      await sourceStorage.uploadFile('books/42/illustration.webp', imageBytes, 'image/webp')

      const dumpPrefix = await executeDump(() => {}, {
        mainClient,
        catalogDbClient: catalogClient,
        databaseUrl: `file:${dbPath}`,
        catalogDatabaseUrl: `file:${catalogDbPath}`,
        dumpMedia: false,
        sourceStorage,
        targetDumpStorage: dumpStorage,
        skipDumpLog: true,
      })

      mainClient.close()
      catalogClient.close()

      // Simulate clean disaster recovery target (empty DB + empty uploads)
      const restoredDbPath = path.join(tmpDir, 'restored-db', 'insight-book.sqlite')
      const restoredCatalogPath = path.join(tmpDir, 'restored-db', 'catalog.sqlite')
      const restoredUploadsDir = path.join(tmpDir, 'restored-uploads')
      const restoredStorage = new LocalStorageService(restoredUploadsDir)

      const result = await restoreDump({
        specificDump: dumpPrefix,
        dbPath: restoredDbPath,
        catalogDbPath: restoredCatalogPath,
        sourceDumpStorage: dumpStorage,
        targetStorage: restoredStorage,
        silent: true,
      })

      expect(result.failed).toBe(0)
      expect(result.restored).toBeGreaterThanOrEqual(3)

      const restoredClient = createClient({ url: `file:${restoredDbPath}` })

      try {
        const pageRow = await restoredClient.execute('SELECT content FROM book_pages WHERE bookId = 42 AND pageNum = 1')
        expect(String(pageRow.rows[0]?.content)).toContain('/api/books/42/assets/illustration.webp')
      }
      finally {
        restoredClient.close()
      }

      const restoredImage = await restoredStorage.getFile('books/42/illustration.webp')
      expect(restoredImage).not.toBeNull()
      expect(Array.from(restoredImage!.buffer)).toEqual(Array.from(imageBytes))
    }
    finally {
      await rm(tmpDir, { recursive: true, force: true })
    }
  })
})
