import { describe, expect, it } from 'vitest'
import { chapterPages, estimateSync, formatSyncSize, syncChapters } from './sync-chapters'

function entry(pageNum: number, imageBytes = 1024) {
  return {
    id: String(pageNum),
    pageNum,
    order: 0,
    level: 1,
    title: `Chapter ${pageNum}`,
    href: '',
    imageBytes,
  }
}

const manga = { type: 'manga', totalPages: 8, toc: [entry(3), entry(6, 4096)] }
const images = { cachePages: true, analyzeSentences: false }

describe('offline chapter selection', () => {
  it('keeps introductory pages, sorts starts and ignores duplicate and invalid entries', () => {
    const chapters = syncChapters({ totalPages: 8, toc: [entry(6), entry(3), entry(6), entry(9), entry(-1)] })
    expect(chapters.map(ch => [ch.first, ch.last])).toEqual([[1, 2], [3, 5], [6, 8]])
    expect(chapterPages([chapters[0], chapters[2]])).toEqual([1, 2, 6, 7, 8])
    expect(chapterPages(syncChapters({ totalPages: 2 }))).toEqual([1, 2])
    expect(syncChapters({ totalPages: 0 })).toEqual([])
  })

  it('uses actual chapter file sizes and charges no tokens for images only', () => {
    const [, first, second] = syncChapters(manga)
    const a = estimateSync(manga, [first], images)
    const b = estimateSync(manga, [second], images)
    expect(a.tokens).toBe(0)
    expect(a.pages).toBe(3)
    expect(b.bytes - a.bytes).toBe(3072)
    expect(estimateSync(manga, [first, second], images).bytes).toBe(a.bytes + b.bytes)
    expect(formatSyncSize(4096, 'en')).toContain('4')
  })

  it('counts required OCR once and updates the forecast for analysis and audio', () => {
    const chapters = syncChapters(manga)
    const ocr = estimateSync(manga, chapters, { ...images, cacheOcr: true })
    const analysis = estimateSync(manga, chapters, { ...images, analyzeWords: true })
    const audio = estimateSync(manga, chapters, { ...images, analyzeWords: true, ttsSentences: true })
    expect(ocr.tokens).toBeGreaterThan(0)
    expect(analysis.tokens).toBeGreaterThan(ocr.tokens)
    expect(audio.tokens).toBeGreaterThan(analysis.tokens)
    expect(audio.bytes).toBeGreaterThan(analysis.bytes)
    expect(estimateSync(manga, chapters, { ...images, analyzeWords: true, cacheOcr: true })).toEqual(analysis)
    expect(estimateSync(manga, [], images)).toEqual({ pages: 0, bytes: 0, tokens: 0 })
  })
})
