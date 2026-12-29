import type { ProfileToken } from './lexical/types'
import { load } from 'cheerio'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import { bookPages } from '../db/schema'
import { bookRepository } from '../repositories/book.repository'
import { tokenizeEnglishProfile } from './lexical/english'
import { collectTextBlocks } from './lexical/html-blocks'
import { getTokenizer } from './lexical/tokenizers'
import { splitIntoSentences } from './sentence-splitter'

interface Term {
  word: string
  name: boolean
  functional: boolean
  forms: string[]
  pages: [number, number][]
}

interface VocabularyPage {
  content: string | null
  pageNum: number
}

function normalizeTerm(text: string) {
  return text.normalize('NFKC').replace(/’/g, '\'').toLowerCase()
}

function getText(content: string, manga: boolean) {
  if (!manga) {
    const $ = load(content, null, false)
    $('script, style, rt, rp').remove()

    return collectTextBlocks($.root().contents().toArray()).map(block => block.fullText)
  }

  try {
    const blocks: unknown = JSON.parse(content)

    if (Array.isArray(blocks))
      return blocks.flatMap(block => typeof block?.text === 'string' ? [String(block.text)] : [])
  }
  catch {
    // Malformed OCR is a missing page, never a request for paid recognition.
  }

  return null
}

interface Occurrence {
  word: string
  form: string
  name: boolean
  functional: boolean
}

// Per-worker cache of lexical data only. Editing a page or refreshing OCR changes the key.
const cache = new Map<string, Occurrence[]>()
let cachedTokens = 0

async function pageTerms(
  content: string,
  manga: boolean,
  language: string,
  lemmas: Map<string, string>,
) {
  const key = `${language}:${manga}:${Bun.hash(content)}`
  const cached = cache.get(key)

  if (cached)
    return cached

  const blocks = getText(content, manga)

  if (!blocks)
    return null

  const words: Occurrence[] = []
  const tokenizer = getTokenizer(language)

  async function collectSentence(sentence: string) {
    const tokens: ProfileToken[] = language === 'en'
      ? tokenizeEnglishProfile(sentence, lemmas)
      : await tokenizer.tokenize(sentence)

    for (const token of tokens) {
      const form = normalizeTerm(token.word)

      if (!/^\p{L}[\p{L}\p{M}\p{N}'・-]*$/u.test(form))
        continue

      words.push({
        word: token.lemma ? normalizeTerm(token.lemma) : form,
        form,
        functional: token.pos === 'u',
        name: Boolean(token.entity || /^n[rst]/u.test(token.pos)),
      })
    }
  }

  for (const text of blocks) {
    for (const sentence of splitIntoSentences(text, language)) {
      await collectSentence(sentence)
    }
  }

  cache.set(key, words)
  cachedTokens += words.length

  while (cachedTokens > 120000 || cache.size > 2000) {
    const oldest = cache.keys().next().value

    if (!oldest)
      break

    cachedTokens -= cache.get(oldest)?.length ?? 0
    cache.delete(oldest)
  }

  return words
}

export async function collectReadingVocabulary(pages: VocabularyPage[], manga: boolean, language: string) {
  const entries = new Map<string, Term>()
  const lemmas = new Map<string, string>()
  const covered: number[] = []

  for (const page of pages) {
    if (page.content === null)
      continue

    const terms = await pageTerms(
      page.content,
      manga,
      language,
      lemmas,
    )

    if (!terms)
      continue

    covered.push(page.pageNum)

    const addTerms = (terms: Occurrence[]) => {
      for (const { word, name, form, functional } of terms) {
        let entry = entries.get(word)

        if (!entry) {
          entry = {
            word,
            name,
            functional,
            forms: [],
            pages: [],
          }
          entries.set(word, entry)
        }

        if (form !== word && entry.forms.length < 8 && !entry.forms.includes(form))
          entry.forms.push(form)

        entry.name &&= name
        entry.functional &&= functional
        const last = entry.pages.at(-1)

        if (last?.[0] === page.pageNum)
          last[1]++
        else
          entry.pages.push([page.pageNum, 1])
      }
    }

    addTerms(terms)
  }

  return { covered, words: [...entries.values()] }
}

export async function extractReadingVocabulary({ bookId, language, manga }: { bookId: number, language: string, manga: boolean }) {
  const pages = manga
    ? await bookRepository.getMangaOcrPages(bookId)
    : await db.select({ pageNum: bookPages.pageNum, content: bookPages.content }).from(bookPages).where(eq(bookPages.bookId, bookId)).orderBy(bookPages.pageNum)

  return collectReadingVocabulary(pages, manga, language)
}
