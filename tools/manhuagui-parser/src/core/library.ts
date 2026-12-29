import type { ChapterInfo } from '../types'
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'

export function safeName(name: string) {
  return name.replace(/[^\p{L}\p{N}_ –-]/gu, '_').trim() || 'book'
}

export interface LocalChapter { ready: boolean, copy: (dir: string) => Promise<number> }

export function scanLibrary(root: string, id: string, chapters: ChapterInfo[], warn: (msg: string) => void) {
  const found = new Map<string, LocalChapter>()
  // Keep at most one source archive open during assembly.
  let current: { file: string, zip: AdmZip } | undefined
  function copier(file: string, folder: string, files: string[]) {
    return async (dir: string) => {
      if (file.endsWith('.cbz') && current?.file !== file)
        current = { file, zip: new AdmZip(file) }
      for (const name of files) {
        const dest = path.join(dir, name)
        if (current?.file === file)
          writeFileSync(dest, current.zip.readFile(`${folder}/${name}`)!)
        else
          copyFileSync(path.join(file, folder, name), dest)
      }
      return files.length
    }
  }
  const base = path.join(root, id)
  const sources: { file: string, ready: boolean }[] = []
  if (existsSync(base)) {
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const temp = entry.name.startsWith('.download-')
      if (entry.isDirectory() || entry.name.endsWith('.cbz'))
        sources.push({ file: path.join(base, entry.name, temp ? 'content' : ''), ready: !temp })
    }
  }

  function scanSource(file: string, ready: boolean) {
    try {
      const zip = file.endsWith('.cbz') ? new AdmZip(file) : undefined
      const entries = zip?.getEntries()
      const records: { url?: string, title?: string, folder: string }[] = JSON.parse(zip
        ? zip.readAsText('chapters.json')
        : readFileSync(path.join(file, 'chapters.json'), 'utf8'))
      for (const { url, title, folder } of records) {
        const matches = chapters.filter(c => url ? c.url === url : title && c.title === title)
        const chapter = matches[0]
        if (matches.length !== 1 || found.get(chapter.url)?.ready || !/^\d+_[^/\\]+$/.test(folder))
          continue
        const files = entries
          ? entries.filter(e => !e.isDirectory && e.entryName.startsWith(`${folder}/`) && e.header.size).map(e => e.name).sort()
          : readdirSync(path.join(file, folder)).filter(n => statSync(path.join(file, folder, n)).size).sort()
        if (files.length !== chapter.pages || files.some((n, i) => !/^page_\d+\.(?:jpg|png)$/.test(n) || Number(n.slice(5, -4)) !== i + 1))
          continue
        found.set(chapter.url, { ready, copy: copier(file, folder, files) })
      }
    }
    catch {
      warn(`Не удалось прочитать ${file}`)
    }
  }

  for (const { file, ready } of sources) {
    scanSource(file, ready)
  }
  return found
}
