import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { describe, expect, it, spyOn } from 'bun:test'
import { restoreDump } from '../../scripts/seed-from-dump'
import { executeDump } from '../../services/dump.service'
import { LocalStorageService } from '../../services/storage.service'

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
      const pluginFiles = ['manifest.json', 'remoteEntry.js', 'assets/index.css', 'plugin.zip'].map(file => `plugins/reader/1.0.0/${file}`)

      for (const key of pluginFiles)
        await sourceStorage.uploadFile(key, new TextEncoder().encode(key))

      const listFiles = sourceStorage.listFilesInFolder.bind(sourceStorage)
      const listFilesSpy = spyOn(sourceStorage, 'listFilesInFolder').mockImplementation(async (prefix, options) => [
        'books/42/',
        ...await listFiles(prefix, options),
      ])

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
      const partialDump = 'dumps/9999-v1-b69ba019-4f06-4a2d-b1ab-f7d8eca2a691'
      const mainSnapshot = (await dumpStorage.getFile(`${dumpPrefix}/db/insight-book.sqlite`))!.buffer
      await dumpStorage.uploadFile(`${partialDump}/db/insight-book.sqlite`, mainSnapshot)

      const restoreOptions = {
        dbPath: restoredDbPath,
        catalogDbPath: restoredCatalogPath,
        sourceDumpStorage: dumpStorage,
        targetStorage: restoredStorage,
        silent: true,
      }

      await expect(restoreDump({ ...restoreOptions, specificDump: partialDump })).rejects.toThrow('incomplete')
      expect(await Bun.file(restoredDbPath).exists()).toBe(false)

      await dumpStorage.uploadFile(`${partialDump}/manifest.json`, new TextEncoder().encode(JSON.stringify({
        version: 1,
        files: ['db/insight-book.sqlite', 'uploads/books/42/illustration.webp'],
      })))
      await expect(restoreDump({ ...restoreOptions, specificDump: partialDump })).rejects.toThrow('incomplete')
      expect(await Bun.file(restoredDbPath).exists()).toBe(false)

      const mediaOnly = 'dumps/9998-media-only'
      await dumpStorage.uploadFile(`${mediaOnly}/uploads/books/test.webp`, imageBytes)
      await dumpStorage.uploadFile(`${mediaOnly}/manifest.json`, new TextEncoder().encode(JSON.stringify({
        version: 1,
        files: ['uploads/books/test.webp'],
      })))
      await expect(restoreDump({ ...restoreOptions, specificDump: mediaOnly })).rejects.toThrow('db/insight-book.sqlite')
      expect(await restoredStorage.getFile('books/test.webp')).toBeNull()
      const result = await restoreDump(restoreOptions)
      expect(result.databases).toHaveLength(2)

      for (const key of pluginFiles)
        expect(new TextDecoder().decode((await restoredStorage.getFile(key))?.buffer)).toBe(key)

      expect(result.dumpPrefix).toBe(`${dumpPrefix}/`)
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

      await dumpStorage.uploadFile(`${partialDump}/db/catalog.sqlite`, new TextEncoder().encode('not a SQLite database'))
      await dumpStorage.uploadFile(`${partialDump}/manifest.json`, new TextEncoder().encode(JSON.stringify({
        version: 1,
        files: ['db/insight-book.sqlite', 'db/catalog.sqlite'],
      })))
      await expect(restoreDump({
        ...restoreOptions,
        dbPath: path.join(tmpDir, 'untouched.sqlite'),
        specificDump: partialDump,
      })).rejects.toThrow()
      expect(await Bun.file(path.join(tmpDir, 'untouched.sqlite')).exists()).toBe(false)

      await sourceStorage.deleteFile('books/42/illustration.webp')
      listFilesSpy.mockResolvedValue(['books/42/illustration.webp'])
      await expect(executeDump(() => {}, {
        databaseUrl: 'libsql://unused.example',
        catalogDatabaseUrl: 'libsql://unused.example',
        dumpMedia: false,
        sourceStorage,
        targetDumpStorage: dumpStorage,
        skipDumpLog: true,
      })).rejects.toThrow('Could not read books/42/illustration.webp')
    }
    finally {
      await rm(tmpDir, { recursive: true, force: true })
    }
  })
})
