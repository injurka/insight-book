import type { ChapterInfo } from '../types'
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'

export function safeName(name: string) {
  return name.replace(/[^\p{L}\p{N}_ –-]/gu, '_').trim() || 'book'
}

export interface LocalChapter { ready: boolean, copy: (dir: string) => Promise<number> }

export function scanLibrary(root: string, id: string, chapters: ChapterInfo[], legacy: string[], warn: (msg: string) => void) {
  const found = new Map<string, LocalChapter>()
  const base = path.join(root, id)
  const sources = legacy.map(file => ({ file: path.join(root, file), old: true, ready: file.endsWith('.cbz') }))
  if (existsSync(base)) {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const temp = entry.name.startsWith('.download-')
      if (entry.isDirectory() || entry.name.endsWith('.cbz'))
        sources.push({ file: path.join(base, entry.name, temp ? 'content' : ''), old: false, ready: !temp })
    }
  }

  for (const { file, old, ready } of sources) {
    try {
      const zip = file.endsWith('.cbz') ? new AdmZip(file) : undefined
      const entries = zip?.getEntries()
      const read = (name: string) => zip ? zip.readAsText(name) : readFileSync(path.join(file, name), 'utf8')
      let records: { url: string, folder: string }[]
      if (old) {
        const folders = entries
          ? [...new Set(entries.map(e => e.entryName.split('/')[0]))].sort()
          : readdirSync(file)
        const marks = zip ? Array.from(read('ComicInfo.xml').matchAll(/Bookmark="([^"]+)"/g), m => m[1]) : []
        records = folders.filter(f => /^\d+_/.test(f) && !f.startsWith('000_')).map((folder, i) => {
          const chapter = chapters[Number(folder.split('_')[0]) - 1]
          const label = chapter?.title.replace(/[^\w\p{Script=Cyrillic} -]/gu, '_')
          const matches = folder.replace(/^\d+_/, '') === label && (!zip || marks[i] === chapter?.title)
          return { folder, url: matches ? chapter.url : '' }
        })
      }
      else {
        records = JSON.parse(read('chapters.json'))
      }
      for (const { url, folder } of records) {
        const chapter = chapters.find(c => c.url === url)
        if (!chapter || found.get(url)?.ready || !/^\d+_[^/\\]+$/.test(folder))
          continue
        const files = entries
          ? entries.filter(e => !e.isDirectory && e.entryName.startsWith(`${folder}/`) && e.header.size).map(e => e.name).sort()
          : readdirSync(path.join(file, folder)).filter(n => statSync(path.join(file, folder, n)).size).sort()
        if (files.length !== chapter.pages || files.some((n, i) => !/^page_\d+\.(?:jpg|png)$/.test(n) || Number(n.slice(5, -4)) !== i + 1))
          continue
        found.set(url, {
          ready,
          async copy(dir) {
            for (const name of files) {
              const dest = path.join(dir, name)
              if (zip)
                writeFileSync(dest, zip.readFile(`${folder}/${name}`)!)
              else
                copyFileSync(path.join(file, folder, name), dest)
            }
            return files.length
          },
        })
      }
    }
    catch {
      warn(`Не удалось прочитать ${file}`)
    }
  }
  return found
}
