import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'bun:test'
import { parseCatalog, positions } from '../utils/config'
import { scanLibrary } from './library'
import { createVolume } from './volume'

it('accepts a series without volumes and validates ranges', () => {
  const url = 'https://www.manhuagui.com/comic/123'
  const book = { series: 'Dr Stone', url }
  expect(parseCatalog(JSON.stringify({ books: [book] }))).toEqual([book])
  expect(parseCatalog(JSON.stringify({ books: [{ ...book, groups: ['单话'], volumes: [] }] }))).toEqual([book])
  expect([...positions('1-3, 3, 5', 5)]).toEqual([1, 2, 3, 5])
  expect(() => positions('1-6', 5)).toThrow()
})

it('recovers committed chapters after interruption and reuses CBZ by URL', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'library-'))
  const chapter = { title: '第01话', url: 'https://www.manhuagui.com/comic/123/1.html', pages: 1 }
  const base = path.join(root, '123')
  const scan = (pages = 1) => scanLibrary(root, '123', [{ ...chapter, pages }], () => {}).get(chapter.url)
  try {
    const first = createVolume(base, 'first')
    await first.chapter(chapter, '001_第01话', async (dir) => {
      writeFileSync(path.join(dir, 'page_001.jpg'), 'image')
      return 1
    })
    first.dispose()
    expect(scan()?.ready).toBe(false)
    expect(scan(2)).toBeUndefined()
    for (const cbz of [true, false]) {
      const next = createVolume(base, 'next')
      await next.chapter(chapter, '002_第01话', scan()!.copy)
      next.finish('Book', cbz)
      next.dispose()
      expect(scan()?.ready).toBe(true)
    }
  }
  finally {
    rmSync(root, { force: true, recursive: true })
  }
})

it('matches imported chapters only by unique title and page count', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'import-'))
  try {
    const dir = path.join(root, '123', 'book')
    const title = '第01话'
    const chapter = { title, pages: 1, url: 'chapter' }
    mkdirSync(path.join(dir, '001__01_'), { recursive: true })
    writeFileSync(path.join(dir, '001__01_', 'page_001.jpg'), 'image')
    const manifest = path.join(dir, 'chapters.json')
    writeFileSync(manifest, JSON.stringify([{ title, folder: '001__01_' }]))
    const scan = (...chapters: typeof chapter[]) => scanLibrary(root, '123', chapters, () => {}).size
    expect(scan(chapter)).toBe(1)
    expect(scan({ ...chapter, pages: 2 })).toBe(0)
    expect(scan(chapter, { ...chapter, url: 'other' })).toBe(0)
    writeFileSync(manifest, JSON.stringify([{ title, folder: '001__01_', url: 'other' }]))
    expect(scan(chapter)).toBe(0)
  }
  finally {
    rmSync(root, { force: true, recursive: true })
  }
})
