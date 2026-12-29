import { load } from 'cheerio'
import { bookRepository } from '../repositories/book.repository'
import { decompressData } from '../utils/compression'
import { hashSentence, isOldFormatAnalysis } from '../utils/helpers'
import { collectTextBlocks } from './lexical/html-blocks'
import { createSentenceSplitter } from './sentence-splitter'

interface CoverageOptions {
  bookId: number
  type: string
  language: string
  targetLanguage: string
}

function getOcrTexts(data: string | null): string[] {
  try {
    const blocks: unknown = JSON.parse(data ?? '[]')

    return Array.isArray(blocks)
      ? blocks.flatMap(block => typeof block?.text === 'string' ? [block.text] : [])
      : []
  }
  catch {
    return []
  }
}

function getHtmlTexts(content: string | null): string[] {
  const $ = load(content ?? '', null, false)

  return collectTextBlocks($.root().contents().toArray()).map(block => block.fullText)
}

function hasTranslation(data: Buffer): boolean {
  try {
    const analysis = JSON.parse(decompressData(data)) as { translation?: unknown } | null

    return !isOldFormatAnalysis(analysis) && typeof analysis?.translation === 'string' && analysis.translation.trim().length > 0
  }
  catch {
    return false
  }
}

const SPLITTER_VERSION = 1
// Per worker. Bound the total number of cached hashes, including empty pages.
const MAX_PAGE_ENTRIES = 125_000
const pageCounts = new Map<string, Map<string, number>>()
let entries = 0

function rememberPage(key: string, counts: Map<string, number>) {
  entries -= (pageCounts.get(key)?.size ?? -1) + 1
  pageCounts.delete(key)
  pageCounts.set(key, counts)
  entries += counts.size + 1

  while (entries > MAX_PAGE_ENTRIES) {
    const oldest = pageCounts.keys().next().value

    if (!oldest)
      break

    entries -= pageCounts.get(oldest)!.size + 1
    pageCounts.delete(oldest)
  }
}

async function countBookSentences({ bookId, type, language, targetLanguage }: CoverageOptions) {
  const manga = type === 'manga'
  const pages = await bookRepository.getCoveragePages(bookId, manga)
  const getTexts = manga ? getOcrTexts : getHtmlTexts
  const prefix = JSON.stringify([bookId, type, language, targetLanguage, SPLITTER_VERSION])
  const missing = new Map<number, string>()
  const split = createSentenceSplitter(language)
  const occurrences = new Map<string, number>()
  let total = 0

  function include(counts: Map<string, number>) {
    for (const [hash, count] of counts) {
      occurrences.set(hash, (occurrences.get(hash) ?? 0) + count)
      total += count
    }
  }

  for (const page of pages) {
    const key = `${prefix}:${page.id}:${page.revision}`
    const saved = pageCounts.get(key)

    if (saved) {
      rememberPage(key, saved)
      include(saved)
    }
    else {
      missing.set(page.id, key)
    }
  }

  const ids = [...missing.keys()]

  for (let i = 0; i < ids.length; i += 100) {
    const batch = await bookRepository.getCoverageContent(bookId, manga, ids.slice(i, i + 100))

    function countPage(page: typeof batch[number]) {
      const counts = new Map<string, number>()

      for (const text of getTexts(page.content)) {
        for (const sentence of split(text)) {
          if (!/[\p{L}\p{N}]/u.test(sentence))
            continue

          const hash = hashSentence(sentence, language, targetLanguage)
          counts.set(hash, (counts.get(hash) ?? 0) + 1)
        }
      }

      rememberPage(missing.get(page.id)!, counts)
      include(counts)
    }

    for (const page of batch) {
      countPage(page)
    }
  }

  return { occurrences, total }
}

export async function getBookSentenceCoverage(options: CoverageOptions) {
  const { bookId, language, targetLanguage } = options
  const { occurrences, total } = await countBookSentences(options)

  if (!total)
    return { translated: 0, total }

  const analyses = await bookRepository.getBookSentenceAnalyses(bookId, language, targetLanguage)
  const statuses = []
  let translated = 0

  for (const { sentenceHash, analysis, hasTranslation: ready } of analyses) {
    const count = occurrences.get(sentenceHash)

    if (!count)
      continue

    const valid = ready ?? (analysis !== null && hasTranslation(analysis))

    if (ready === null && analysis)
      statuses.push({ sentenceHash, analysis, translated: valid })

    if (valid)
      translated += count
  }

  if (statuses.length)
    await bookRepository.cacheTranslationStatus(statuses)

  return { translated, total }
}
