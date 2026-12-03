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

async function countBookSentences({ bookId, type, language, targetLanguage }: CoverageOptions) {
  const pages = await (type === 'manga' ? bookRepository.getMangaOcrPages(bookId) : bookRepository.getBookPages(bookId))
  const getTexts = type === 'manga' ? getOcrTexts : getHtmlTexts
  const split = createSentenceSplitter(language)
  const occurrences = new Map<string, number>()
  let total = 0

  for (const page of pages) {
    for (const text of getTexts(page.content)) {
      for (const sentence of split(text)) {
        if (!/[\p{L}\p{N}]/u.test(sentence))
          continue

        const hash = hashSentence(sentence, language, targetLanguage)
        occurrences.set(hash, (occurrences.get(hash) ?? 0) + 1)
        total++
      }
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
  let translated = 0

  for (const { sentenceHash, analysis } of analyses) {
    const count = occurrences.get(sentenceHash)

    if (count && hasTranslation(analysis))
      translated += count
  }

  return { translated, total }
}
