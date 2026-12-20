import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'bun:test'
import { LocalStorageService, resolveSafeStoragePath } from './storage.service'

it('blocks path traversal, backslashes, null bytes, and root escapes', () => {
  const root = '/tmp/insight-uploads'
  expect(() => resolveSafeStoragePath(root, '../configs/ai-config.json')).toThrow()
  expect(() => resolveSafeStoragePath(root, 'covers/../../etc/passwd')).toThrow()
  expect(() => resolveSafeStoragePath(root, 'covers\\..\\secret.txt')).toThrow()
  expect(() => resolveSafeStoragePath(root, 'covers/a\0.png')).toThrow()
  expect(() => resolveSafeStoragePath(root, '/')).toThrow()
  expect(resolveSafeStoragePath(root, 'covers/book_1.webp')).toBe(path.join(root, 'covers', 'book_1.webp'))
})

it('recursively lists nested files inside books/ and dumps/', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'insight-storage-test-'))

  try {
    const storage = new LocalStorageService(tmpDir)
    await storage.uploadFile('books/manga-1/page_1.webp', Buffer.from('p1'))
    await storage.uploadFile('books/manga-1/ch2/page_2.webp', Buffer.from('p2'))
    await storage.uploadFile('dumps/snapshot/db/catalog.sqlite', Buffer.from('db'))
    expect(await storage.sizeBytes()).toBe(6)
    expect(await storage.sizeBytes('books/manga-1/')).toBe(4)
    expect(await storage.sizeBytes('missing/')).toBe(0)
    const files = (await storage.listFilesInFolder('books/')).sort()
    expect(files).toEqual(['books/manga-1/ch2/page_2.webp', 'books/manga-1/page_1.webp'])
    expect(await storage.listFilesInFolder('dumps/')).toEqual(['dumps/snapshot/db/catalog.sqlite'])
  }
  finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})
