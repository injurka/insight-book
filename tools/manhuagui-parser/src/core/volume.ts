import type { ChapterInfo } from '../types'
import type { BookmarkInfo } from './metadata'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { writeComicInfo } from './metadata'
import { packToCbz } from './zipper'

export function isNewPageImage(src: string, previous: string) {
  return !!src && src !== previous && /^(?:https?:\/\/|\/)/i.test(src)
    && !/(?:loading|pixel|none)\.gif(?:[?#]|$)/i.test(src)
}

function nextOutput(base: string, title: string, cbz: boolean) {
  let index = 0
  while (true) {
    const suffix = index ? ` (${index + 1})` : ''
    const dest = path.join(base, title + suffix + (cbz ? '.cbz' : ''))
    if (!existsSync(dest))
      return dest
    index++
  }
}

export function createVolume(base: string, title: string) {
  mkdirSync(base, { recursive: true })
  const temp = mkdtempSync(path.join(base, '.download-'))
  const content = path.join(temp, 'content')
  mkdirSync(content)
  let pageCount = 0
  const records: { url: string, folder: string }[] = []
  let finished = false
  const bookmarks: BookmarkInfo[] = []
  const skipped: string[] = []

  return {
    skipped,
    async cover(download: (prefix: string) => Promise<string>) {
      const file = await download(path.join(temp, 'cover'))
      if (!statSync(file).size)
        throw new Error('Пустая обложка')
      renameSync(file, path.join(content, `000_cover${path.extname(file)}`))
      pageCount++
    },
    async chapter(chapter: ChapterInfo, folder: string, download: (dir: string) => Promise<number>) {
      const work = mkdtempSync(path.join(temp, 'chapter-'))
      try {
        const pages = await download(work)
        const names = readdirSync(work).sort()
        if (!pages || pages !== chapter.pages || pages !== names.length)
          throw new Error(`Получено ${names.length} из ${chapter.pages} страниц`)
        for (const [index, name] of names.entries()) {
          const number = String(index + 1).padStart(Math.max(3, String(pages).length), '0')
          if (![`page_${number}.png`, `page_${number}.jpg`].includes(name) || !statSync(path.join(work, name)).size)
            throw new Error(`Неверная страница ${number}`)
        }
        renameSync(work, path.join(content, folder))
        records.push({ url: chapter.url, folder })
        const manifest = path.join(temp, 'chapters.json')
        writeFileSync(manifest, JSON.stringify(records))
        renameSync(manifest, path.join(content, 'chapters.json'))
        bookmarks.push({ pageIndex: pageCount, title: chapter.title })
        pageCount += pages
      }
      catch (error) {
        skipped.push(chapter.title)
        rmSync(work, { recursive: true, force: true })
        throw error
      }
    },
    finish(comicTitle: string, cbz: boolean) {
      if (!bookmarks.length)
        throw new Error('Нет полностью загруженных глав')
      writeComicInfo(content, comicTitle, pageCount, bookmarks)
      const output = nextOutput(base, title + (skipped.length ? '.partial' : ''), cbz)
      const ready = cbz ? packToCbz(content, temp, 'complete') : content
      renameSync(ready, output)
      finished = true
      return output
    },
    dispose() {
      if (!finished && bookmarks.length)
        return
      rmSync(temp, { recursive: true, force: true })
    },
  }
}
