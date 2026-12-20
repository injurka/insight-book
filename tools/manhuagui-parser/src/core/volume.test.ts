import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { expect, it } from 'bun:test'
import { createVolume, isNewPageImage } from './volume'

it('rejects placeholders and a stale URL even on the last attempt', () => {
  for (const url of ['', '/loading.gif', '/none.gif?retry', '/pixel.gif', '/1.jpg'])
    expect(isNewPageImage(url, '/1.jpg')).toBe(false)
  expect(isNewPageImage('/2.jpg', '/1.jpg')).toBe(true)
})

it('only bookmarks committed chapters and isolates partial runs from retries', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'volume-'))
  try {
    for (const fail of [true, false]) {
      const volume = createVolume(base, 'book')
      try {
        for (const title of ['001', '002', '003']) {
          const pending = volume.chapter({ title, pages: 2, url: '' }, title, async (folder) => {
            writeFileSync(path.join(folder, 'page_001.jpg'), 'image')
            if (fail && title === '002')
              throw new Error('interrupted')
            writeFileSync(path.join(folder, 'page_002.jpg'), 'image')
            return 2
          })
          if (fail && title === '002')
            await expect(pending).rejects.toThrow('interrupted')
          else
            await pending
        }
        const file = volume.finish('Title', true)
        const zip = new AdmZip(file)
        const pages = zip.getEntries().filter(entry => entry.entryName.endsWith('.jpg'))
        expect(pages).toHaveLength(fail ? 4 : 6)
        const xml = zip.readAsText('ComicInfo.xml')
        expect(xml).toContain(fail ? 'Image="2" Bookmark="003"' : 'Image="4" Bookmark="003"')
        expect(xml.includes('Bookmark="002"')).toBe(!fail)
        expect(file.endsWith('.partial.cbz')).toBe(fail)
      }
      finally {
        volume.dispose()
      }
    }
  }
  finally {
    rmSync(base, { recursive: true, force: true })
  }
})
