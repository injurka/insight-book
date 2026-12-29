import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'
import * as cheerio from 'cheerio'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import * as schema from '../db/schema'
import { bookRepository } from '../repositories/book.repository'
import { tokenizeEnglishProfile } from './lexical/english'
import { collectTextBlocks } from './lexical/html-blocks'
import { LexicalProfile } from './lexical/profile'
import { tokenizeText } from './lexical/tokenizers'
import { splitIntoSentences } from './sentence-splitter'

export { tokenizeHtmlPage, tokenizeOcrBlocks } from './lexical/reader-tokenizer'
export { initNLP } from './lexical/tokenizers'

export interface PlainTextToken {
  word: string
  pos: string
  tokenIdx: number
  isPunct: boolean
  spacingClass: string
}

export interface PlainTextSentence {
  sentId: number
  rawSent: string
  tokens: PlainTextToken[]
}

export async function tokenizePlainText(text: string, language: string, baseSentId = 0): Promise<{ sentences: PlainTextSentence[] }> {
  if (!text || !text.trim()) {
    return { sentences: [] }
  }

  const lang = normalizeLanguageCode(language)
  const rawSentences = splitIntoSentences(text, lang)
  const isCjk = ['zh', 'ja'].includes(lang)

  const sentences: PlainTextSentence[] = []
  let currentSentId = baseSentId

  async function tokenizeSentence(raw: string) {
    const trimmed = raw.trim()

    if (!trimmed)
      return

    const tokens = await tokenizeText(raw, lang)
    const finalTokens: PlainTextToken[] = []
    let wordIdx = 0

    for (const token of tokens) {
      if (/^\s+$/.test(token.word)) {
        if (finalTokens.length > 0 && !isCjk) {
          finalTokens[finalTokens.length - 1].spacingClass = 'add-space'
        }

        continue
      }

      const trimmedWord = token.word.trim()
      const hadTrailingSpace = /\s$/.test(token.word)
      const isWord = /[\p{L}\p{N}]/u.test(trimmedWord)

      finalTokens.push({
        word: trimmedWord,
        pos: token.pos,
        tokenIdx: isWord ? wordIdx++ : 0,
        isPunct: !isWord,
        spacingClass: (!isCjk && hadTrailingSpace) ? 'add-space' : '',
      })
    }

    sentences.push({
      sentId: currentSentId++,
      rawSent: trimmed,
      tokens: finalTokens,
    })
  }

  for (const raw of rawSentences) {
    await tokenizeSentence(raw)
  }

  return { sentences }
}

export async function analyzeBookVocabulary(bookId: number, language: string) {
  language = normalizeLanguageCode(language)
  const book = await db.select({ type: schema.books.type }).from(schema.books).where(eq(schema.books.id, bookId)).get()
  const profile = new LexicalProfile(language)
  const lemmaCache = new Map<string, string>()
  let totalSentencesCount = 0
  let pageIndex = 0

  async function processSentences(sentences: string[]) {
    for (const raw of sentences) {
      if (!/[\p{L}\p{N}]/u.test(raw))
        continue

      totalSentencesCount++
      const tokens = language === 'en' ? tokenizeEnglishProfile(raw, lemmaCache) : await tokenizeText(raw, language)
      profile.addSentence(tokens, pageIndex)
    }
  }

  if (book?.type === 'manga') {
    const pages = await bookRepository.getMangaOcrPages(bookId)

    for (const page of pages) {
      pageIndex++

      if (!page.content)
        continue

      const blocks = JSON.parse(page.content)

      for (const block of blocks) {
        const sentences = splitIntoSentences(block.text || '', language)
        await processSentences(sentences)
      }
    }
  }
  else {
    const pages = await db.select({ content: schema.bookPages.content }).from(schema.bookPages).where(eq(schema.bookPages.bookId, bookId)).orderBy(schema.bookPages.pageNum)

    for (const page of pages) {
      pageIndex++
      const $ = cheerio.load(page.content, null, false)

      for (const block of collectTextBlocks($.root().contents().toArray()))
        await processSentences(splitIntoSentences(block.fullText, language))
    }
  }

  return { ...profile.finish(), totalSentences: totalSentencesCount }
}
