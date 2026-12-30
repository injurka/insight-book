import type { Book, DictDeck, Highlight, LlmAnalysis, PagePayload, TocItem, UserDictItem } from '~/01.shared/types/models'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'

const onQuotaExceededMock = vi.hoisted(() => vi.fn())

vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: vi.fn() }))

const { acceptAuthSession, clearAuthSession } = await import('~/00.infrastructure/http/auth-session.service')
const { missingMangaPages } = await import('./offline-eviction')
const { offlineDb, InsightBookOfflineDB } = await import('./offline-db')
const { configureOfflineService, offlineService } = await import('./offline.service')

const metadata = {
  id: 'audio-id',
  model: 'tts-1',
  provider: 'aihubmix.com',
  voice: 'alloy',
  requestedVoice: 'Kore',
  createdAt: '2026-10-05T00:00:00Z',
}
const media = new Map<string, Response>()
const absolute = (path: string) => new URL(path, 'https://example.test').href
const cache = {
  match: async (path: string | Request) => media.get(absolute(typeof path === 'string' ? path : path.url))?.clone(),
  put: async (path: string | Request, response: Response) => { media.set(absolute(typeof path === 'string' ? path : path.url), response.clone()) },
  keys: async () => [...media.keys()].map(url => new Request(url)),
  delete: async (path: string | Request) => media.delete(absolute(typeof path === 'string' ? path : path.url)),
}

async function clearAllDexieTables(): Promise<void> {
  await Promise.all(offlineDb.tables.map(table => table.clear()))
}

beforeEach(async () => {
  await clearAllDexieTables()
  media.clear()
  offlineService.clearMemoryCache()
  onQuotaExceededMock.mockClear()
  configureOfflineService({
    onQuotaExceeded: onQuotaExceededMock,
    maxCacheBytes: 150 * 1024 * 1024,
  })
  localStorage.clear()
  clearAuthSession({ broadcast: false })
  acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', '1')
  vi.stubGlobal('caches', { open: async () => cache, delete: vi.fn().mockResolvedValue(true) })
})

it('preserves pending edits and cached data when adding revision tracking to a v7 database', async () => {
  const { default: Dexie } = await import('dexie')
  const upgraded = new InsightBookOfflineDB('test-offline-upgrade')
  const previous = new Dexie(upgraded.name)
  const schema = offlineDb.tables.filter(table => table.name !== 'cacheRevisions').map(({ name, schema }) => [
    name,
    [schema.primKey, ...schema.indexes].map(index => index.src).join(','),
  ])
  previous.version(7).stores(Object.fromEntries(schema))
  const draft = {
    type: 'highlights.create',
    scope: 'u1',
    status: 'pending',
    createStarted: true,
    revision: 1,
    payload: { tempId: -1, data: { note: 'draft' } },
  }
  const page = { scope: 'u1', targetLang: 'ru', optionsKey: '{}', page: { items: [] } }

  try {
    await previous.table('outboxMutations').add(draft)
    await previous.table('dictionaryPages').put(page)
    previous.close()
    await upgraded.open()
    expect(await upgraded.cacheRevisions.count()).toBe(0)
    expect(await upgraded.outboxMutations.toArray()).toMatchObject([draft])
    expect(await upgraded.dictionaryPages.get(['u1', 'ru', '{}'])).toEqual(page)
  }
  finally {
    previous.close()
    await upgraded.delete()
  }
})

it('patches both cached views without persisting object URLs or overwriting newer positions', async () => {
  const book = { id: 7, title: 'Before', currentPage: 3 } as Book
  await offlineService.saveBookInfo(7, { ...book, currentPage: 5 })
  await offlineService.saveBooksList([book])
  const patch = Object.freeze({ title: 'After', localCoverUrl: 'blob:temporary' })

  await offlineService.patchBook(7, patch)

  expect(await offlineService.getBookInfo(7)).toEqual({ ...book, title: 'After', currentPage: 5 })
  expect(await offlineService.getBooksList()).toEqual([{ ...book, title: 'After' }])
  expect(patch.localCoverUrl).toBe('blob:temporary')
})

it('tracks 200 pages, overwrites and purges without scanning pages after initialization', async () => {
  const { getTrackedScopeBytes } = await import('./offline-quota')
  expect(await getTrackedScopeBytes('u1')).toBe(0)
  const where = vi.spyOn(offlineDb.bookPages, 'where')
  const save = (pageNum: number, length = 500) => offlineService.savePage(1, pageNum, {
    pageNum,
    bookId: 1,
    totalPages: 200,
    content: 'a'.repeat(length),
  })

  for (let i = 1; i <= 200; i++)
    await save(i)

  await Promise.all([save(1, 200), save(1, 100), save(2, 300)])
  expect(where).not.toHaveBeenCalledWith('scope')
  where.mockRestore()
  const records = await offlineDb.bookPages.toArray()
  expect(records).toHaveLength(200)
  const total = records.reduce((sum, record) => sum + record.sizeBytes, 0)
  expect(await getTrackedScopeBytes('u1')).toBe(total)
  await offlineDb.cacheUsage.delete('u1')
  expect(await getTrackedScopeBytes('u1')).toBe(total)
  await offlineService.clearBookCache(1)
  expect(await getTrackedScopeBytes('u1')).toBe(0)
}, 15000)

it('does not credit a failed Cache API eviction to the available space', async () => {
  const { evictLruForScope } = await import('./offline-eviction')
  await offlineService.saveImage(7, 1, new Blob(['image']))
  const deletion = vi.spyOn(cache, 'delete').mockRejectedValueOnce(new Error('I/O failure'))

  try {
    expect(await evictLruForScope('u1', 1)).toBe(0)
    expect(await offlineDb.cacheUsage.get('u1')).toMatchObject({ sizeBytes: 5 })
    expect(await offlineDb.mediaBlobs.count()).toBe(1)
    expect(await evictLruForScope('u1', 1)).toBe(5)
    expect(await offlineDb.cacheUsage.get('u1')).toMatchObject({ sizeBytes: 0 })
  }
  finally {
    deletion.mockRestore()
  }
})

it('invalidates offline pages after changing book language', async () => {
  const info = { id: 7, title: 'Book', language: 'en' } as Book
  await offlineService.saveBookInfo(7, info)
  await offlineService.saveBooksList([info])
  const page = {
    bookId: 7,
    pageNum: 1,
    totalPages: 1,
    content: 'old',
    nlpVersion: 1,
    nlpLanguage: 'en',
  }
  await offlineService.savePage(7, 1, page)
  expect(await offlineService.getPage(7, 1)).toEqual(page)
  await offlineService.saveBooksList([{ ...info, language: 'zh' }])
  expect(await offlineService.getPage(7, 1)).toBeNull()
  expect(await offlineDb.cacheUsage.get('u1')).toMatchObject({ sizeBytes: 0 })
  expect(await offlineService.savePage(7, 1, page)).toBe(false)
  expect(await offlineDb.bookPages.count()).toBe(0)
  expect(await offlineService.getPage(7, 1)).toBeNull()
})

it('keeps deck snapshots separate by translation language', async () => {
  const decks = [{ id: 1, name: 'Ru', language: 'en' }] as DictDeck[]
  await offlineService.saveDecks(decks, 'ru')
  await offlineService.saveDecks([{ ...decks[0], id: 2 }], 'zh')
  expect(await offlineService.getDecks('ru')).toEqual(decks)
  expect((await offlineService.getDecks('zh'))?.[0].id).toBe(2)
  expect(await offlineService.getDecks('de')).toBeNull()
})

describe('manga cache', () => {
  const page: PagePayload = {
    bookId: 7,
    pageNum: 1,
    totalPages: 1,
    type: 'manga',
    imageUrl: '/api/books/7/page/1/image',
    content: '',
    ocrBlocks: [],
    ocrVersion: 'v2',
  }
  it('requires both the metadata and the image and detects browser eviction', async () => {
    await offlineService.saveBooksList([{ id: 7, title: 'Manga', type: 'manga', totalPages: 1 } as Book])
    await offlineService.savePage(7, 1, page)
    const ready = async () => (await offlineService.getCacheStats()).bookStats[7].cachedPages
    expect(await ready()).toEqual([])
    await offlineService.saveImage(7, 1, new Blob(['image']))
    expect(await ready()).toEqual([1])
    expect(await missingMangaPages(
      'u1',
      7,
      1,
      { images: true, ocr: true },
    )).toEqual({ missing: [], unrecognized: [] })
    media.clear()
    expect(await ready()).toEqual([])
    expect((await offlineService.getCacheStats()).bookStats[7].imagesCount).toBe(0)
    expect(await missingMangaPages(
      'u1',
      7,
      1,
      { images: true, ocr: false },
    )).toEqual({ missing: [1], unrecognized: [] })
  })

  it('ignores pages outside the selected chapters when auditing images and OCR', async () => {
    await offlineService.savePage(7, 2, { ...page, pageNum: 2 })
    await offlineService.saveImage(7, 2, new Blob(['image']))
    expect(await missingMangaPages(
      'u1',
      7,
      5,
      { images: true, ocr: true, pages: [2, 4] },
    )).toEqual({ missing: [4], unrecognized: [] })
  })

  it('checks text-only downloads without requiring images and counts omitted pages', async () => {
    await offlineService.savePage(7, 1, page)
    await offlineService.savePage(7, 2, { ...page, pageNum: 2, ocrBlocks: undefined })
    expect(await missingMangaPages(
      'u1',
      7,
      3,
      { images: false, ocr: true },
    )).toEqual({ missing: [], unrecognized: [2, 3] })
  })

  it('invalidates OCR and the dictionary without evicting an IndexedDB image', async () => {
    vi.stubGlobal('caches', { open: async () => null })
    await offlineService.savePage(7, 1, page)
    await offlineService.saveImage(7, 1, new Blob(['image']))
    await offlineService.savePageDictionary(7, 1, { hello: { transcription: '', translation: 'привет' } })
    await offlineService.invalidateMangaOcr(7)
    expect(await offlineService.getPageDictionary(7, 1)).toBeNull()
    expect((await offlineService.getPage(7, 1))?.ocrBlocks).toBeUndefined()
    expect(await missingMangaPages(
      'u1',
      7,
      1,
      { images: true, ocr: true },
    )).toEqual({ missing: [], unrecognized: [1] })
    await offlineService.discardImage(7, 1)
    expect(await offlineService.getImage(7, 1)).toBeNull()
  })
})

describe('tTS offline persistence', () => {
  it('reuses legacy audio for default and reports unknown provenance', async () => {
    media.set(absolute('/offline/u1/tts/mp3_v1_1_longanhuan_v3.6_hello.'), new Response('old audio'))
    const blob = await offlineService.getTtsBlob('mp3_v1_1_default_hello.')
    expect(await blob?.text()).toBe('old audio')
    expect((await offlineService.getTtsMetadata('mp3_v1_1_default_hello.'))?.model).toBe('unknown')
  })

  it('preserves actual fallback provenance in Cache API', async () => {
    await offlineService.saveTts('mp3_v1_1_Kore_hello.', 'QUJD', metadata)
    expect(await (await offlineService.getTtsBlob('mp3_v1_1_default_hello.'))?.text()).toBe('ABC')
    expect(await offlineService.getTtsMetadata('mp3_v1_1_default_hello.')).toEqual(metadata)
  })

  it('keeps another user’s cached audio isolated', async () => {
    await offlineService.saveTts('mp3_v1_1_Kore_hello.', 'QUJD', metadata)
    localStorage.setItem('insight_uid', '2')
    expect(await offlineService.getTtsBlob('mp3_v1_1_default_hello.')).toBeNull()
  })

  it('stores and reads indexed TTS fallback when Cache API is unavailable', async () => {
    vi.stubGlobal('caches', { open: async () => null })
    await offlineService.saveTts('mp3_v1_1_longanhuan_v3.6_hello.', 'QUJD')
    expect(await (await offlineService.getTtsBlob('mp3_v1_1_default_hello.'))?.text()).toBe('ABC')
    expect((await offlineService.getTtsMetadata('mp3_v1_1_default_hello.'))?.model).toBe('unknown')

    await offlineService.saveTts('mp3_v1_1_Kore_new.', 'QUJD', metadata)
    expect(await offlineService.getTtsMetadata('mp3_v1_1_default_new.')).toEqual(metadata)
  })
})

describe('dictionary offline invalidation', () => {
  it('clears dictionary snapshots, words and pages while preserving decks, books and other users', async () => {
    const word = { id: 1, word: 'gift', language: 'en', targetLanguage: 'ru' } as UserDictItem
    await offlineService.saveDictionary([word])
    await offlineService.saveDictionaryWord(word)
    await offlineService.saveDictionaryPage({ limit: 10 }, {
      items: [word],
      total: 1,
      totalWords: 1,
      nextOffset: null,
      languages: ['en'],
      deckCounts: [],
    })
    await offlineService.saveDecks([{
      id: 1,
      userId: 1,
      name: 'Main',
      language: 'en',
      createdAt: '2026-01-01',
    } as DictDeck])
    await offlineService.savePage(1, 1, { bookId: 1, pageNum: 1, totalPages: 10, content: 'book' })

    // Seed another user's dictionary
    localStorage.setItem('insight_uid', '2')
    await offlineService.saveDictionaryWord({ ...word, word: 'other' })
    localStorage.setItem('insight_uid', '1')

    await offlineService.invalidateDictionaryCache()

    expect(await offlineService.getDictionary()).toBeNull()
    expect(await offlineService.getDictionaryWord('gift', 'en')).toBeNull()
    expect(await offlineService.getDictionaryPage({ limit: 10 })).toBeNull()
    expect(await offlineService.getDecks()).toHaveLength(1)
    expect(await offlineService.getPage(1, 1)).toMatchObject({ content: 'book' })

    localStorage.setItem('insight_uid', '2')
    expect(await offlineService.getDictionaryWord('other', 'en')).toMatchObject({ word: 'other' })
  })
})

describe('dictionary offline word identity', () => {
  it('keeps identical spellings separate by source and target language and user', async () => {
    const english = { word: 'gift', language: 'en', targetLanguage: 'ru', translation: 'подарок' } as UserDictItem
    const german = { word: 'gift', language: 'de', targetLanguage: 'ru', translation: 'яд' } as UserDictItem
    await offlineService.saveDictionaryWord(english)
    await offlineService.saveDictionaryWord(german)
    expect(await offlineService.getDictionaryWord('gift', 'en')).toEqual(english)
    expect(await offlineService.getDictionaryWord('gift', 'de')).toEqual(german)

    localStorage.setItem('global-app-language', JSON.stringify('zh'))
    expect(await offlineService.getDictionaryWord('gift', 'en')).toBeNull()

    localStorage.removeItem('global-app-language')
    localStorage.setItem('insight_uid', '2')
    expect(await offlineService.getDictionaryWord('gift', 'en')).toBeNull()
  })
})

describe('dictionary links without source language offline', () => {
  it('opens a unique word cached individually', async () => {
    const card = { id: 1, word: 'gift', language: 'en', targetLanguage: 'ru' } as UserDictItem
    await offlineService.saveDictionaryWord(card)
    expect(await offlineService.getDictionaryWord('gift')).toEqual(card)
  })

  it('does not guess a language when individual caches contradict an older full snapshot', async () => {
    const english = { id: 1, word: 'gift', language: 'en', targetLanguage: 'ru' } as UserDictItem
    const german = { id: 2, word: 'gift', language: 'de', targetLanguage: 'ru' } as UserDictItem
    await offlineService.saveDictionary([english])
    await offlineService.saveDictionaryWord(english)
    await offlineService.saveDictionaryWord(german)
    expect(await offlineService.getDictionaryWord('gift')).toBeNull()
    expect(await offlineService.getDictionaryWord('gift', 'en')).toEqual(english)
    expect(await offlineService.getDictionaryWord('gift', 'de')).toEqual(german)
  })

  it('uses the full snapshot when needed and excludes other target languages', async () => {
    const card = { id: 1, word: 'gift', language: 'en', targetLanguage: 'ru' } as UserDictItem
    await offlineService.saveDictionary([card])
    expect(await offlineService.getDictionaryWord('gift')).toEqual(card)
    localStorage.setItem('global-app-language', JSON.stringify('zh'))
    expect(await offlineService.getDictionaryWord('gift')).toBeNull()
  })
})

describe('books, media, analysis, cache stats, and LRU eviction', () => {
  it('stores and retrieves book pages, metadata, toc, highlights, decks, dictionary pages, and page dicts', async () => {
    const book = { id: 7, title: 'Dune', totalPages: 20, createdAt: '2026-01-01' } as Book
    const page = { bookId: 7, pageNum: 1, totalPages: 20, content: 'Arrakis' } as PagePayload
    const toc = [{
      id: '1',
      href: 'c1',
      title: 'Ch 1',
      order: 0,
      level: 1,
    }] as TocItem[]
    const highlights = [{
      id: 1,
      userId: 1,
      bookId: 7,
      text: 'Spice',
      color: 'yellow',
      pageNum: 1,
      createdAt: '2026-01-01',
    }] as Highlight[]
    const decks = [{
      id: 1,
      userId: 1,
      name: 'Main',
      language: 'en',
      targetLanguage: 'ru',
      createdAt: '2026-01-01',
    }] as DictDeck[]

    await offlineService.saveBooksList([book])
    await offlineService.saveBookInfo(7, book)
    await offlineService.saveToc(7, toc)
    await offlineService.saveHighlights(7, highlights)
    await offlineService.savePage(7, 1, page)
    await offlineService.savePageDictionary(7, 1, { spice: { transcription: 'spaɪs', translation: 'пряность' } })
    await offlineService.saveDecks(decks)
    await offlineService.saveDictionaryPage({ limit: 10 }, {
      items: [],
      total: 0,
      totalWords: 0,
      nextOffset: null,
      languages: [],
      deckCounts: [],
    })

    expect(await offlineService.getBooksList()).toEqual([book])
    expect(await offlineService.getBookInfo(7)).toEqual(book)
    expect(await offlineService.getToc(7)).toEqual(toc)
    expect(await offlineService.getHighlights(7)).toEqual(highlights)
    expect(await offlineService.getPage(7, 1)).toEqual(page)
    expect(await offlineService.getPageDictionary(7, 1)).toEqual({ spice: { transcription: 'spaɪs', translation: 'пряность' } })
    expect(await offlineService.getDecks()).toEqual(decks)
    expect(await offlineService.getDictionaryPage({ limit: 10 })).toMatchObject({ total: 0 })
  })

  it('stores images and covers in Cache API and falls back to IndexedDB when Cache API is unavailable', async () => {
    const imgBlob = new Blob(['png-data'], { type: 'image/png' })
    const coverBlob = new Blob(['jpg-data'], { type: 'image/jpeg' })

    await offlineService.saveImage(7, 1, imgBlob)
    await offlineService.saveCover(7, coverBlob)
    expect(await (await offlineService.getImage(7, 1))?.text()).toBe('png-data')
    expect(await (await offlineService.getCover(7))?.text()).toBe('jpg-data')

    vi.stubGlobal('caches', { open: async () => null })
    await offlineService.saveImage(7, 2, imgBlob)
    await offlineService.saveCover(8, coverBlob)
    expect(await (await offlineService.getImage(7, 2))?.text()).toBe('png-data')
    expect(await (await offlineService.getCover(8))?.text()).toBe('jpg-data')
  })

  it('looks up visible covers with one bulk read and isolates account data', async () => {
    await offlineService.saveCover(7, new Blob(['seven']))
    await offlineService.saveCover(9, new Blob(['nine']))
    const bulk = vi.spyOn(offlineDb.mediaBlobs, 'bulkGet')

    try {
      const covers = await offlineService.getCovers([7, 8, 9])
      expect(bulk).toHaveBeenCalledOnce()
      expect(await covers.get(7)?.text()).toBe('seven')
      expect(covers.has(8)).toBe(false)
      expect(await covers.get(9)?.text()).toBe('nine')
      localStorage.setItem('insight_uid', '2')
      expect((await offlineService.getCovers([7, 8, 9])).size).toBe(0)
    }
    finally {
      bulk.mockRestore()
    }
  })

  it('reports failed offline writes and keeps failed analysis out of the memory cache', async () => {
    const quota = new DOMException('Storage full', 'QuotaExceededError')
    const analyses = vi.spyOn(offlineDb.analyses, 'put').mockRejectedValue(quota)
    const audio = vi.spyOn(offlineDb.mediaBlobs, 'put').mockRejectedValue(quota)
    vi.stubGlobal('caches', { open: async () => null })

    try {
      const result = { transcription: '', translation: 'Привет', grammarRules: [], vocabulary: [] }
      expect(await offlineService.saveAnalysis('Hello', result, 'en')).toBe(false)
      expect(await offlineService.getAnalysis('Hello', 'en')).toBeNull()
      expect(await offlineService.saveTts('mp3_v1_1_Kore_hello.', 'QUJD', metadata)).toBe(false)
      expect(await offlineService.getTtsBlob('mp3_v1_1_Kore_hello.')).toBeNull()
    }
    finally {
      analyses.mockRestore()
      audio.mockRestore()
    }
  })

  it('uses L1 RAM cache and L2 Dexie for LLM analysis and clears L1 on clearMemoryCache()', async () => {
    localStorage.clear()
    localStorage.setItem('insight_auth_mode', 'single')
    const analysis: LlmAnalysis = {
      transcription: 'həˈloʊ',
      translation: 'привет',
      grammarRules: [],
      vocabulary: [],
    }

    await offlineService.saveAnalysis('Hello', analysis, 'en')
    expect(await offlineService.getAnalysis('Hello', 'en')).toEqual(analysis)

    offlineService.clearMemoryCache()
    expect(await offlineService.getAnalysis('Hello', 'en')).toEqual(analysis)
    expect(await offlineService.getAnalysis('', 'en')).toBeNull()
  })

  it('loads multiple cached analyses in bulk from L1 RAM and L2 Dexie', async () => {
    const first: LlmAnalysis = {
      transcription: '',
      translation: 'первое',
      grammarRules: [],
      vocabulary: [],
    }
    const second: LlmAnalysis = {
      transcription: '',
      translation: 'второе',
      grammarRules: [],
      vocabulary: [],
    }

    await offlineService.saveAnalysis('First sentence.', first, 'en')
    await offlineService.saveAnalysis('Second sentence.', second, 'en')
    offlineService.clearMemoryCache()

    // Warm only the first sentence into L1 so bulk lookup exercises both L1 hit and L2 bulkGet.
    expect(await offlineService.getAnalysis('First sentence.', 'en')).toEqual(first)

    const result = await offlineService.getAnalyses([
      'First sentence.',
      'Second sentence.',
      'Missing sentence.',
      '',
    ], 'en')

    expect(result.size).toBe(2)
    expect(result.get('First sentence.')).toEqual(first)
    expect(result.get('Second sentence.')).toEqual(second)
    expect(result.has('Missing sentence.')).toBe(false)
    expect((await offlineService.getAnalyses(['First sentence.'], 'de')).size).toBe(0)
  })

  it('separates page dicts from pages, counts versioned TTS & dictionary words accurately, and clears one book', async () => {
    const book = { id: 7, title: 'Dune', totalPages: 20, createdAt: '2026-01-01' } as Book
    const otherBook = { id: 8, title: 'Foundation', totalPages: 15, createdAt: '2026-01-01' } as Book

    await offlineService.saveBooksList([book, otherBook])
    await offlineService.saveBookInfo(7, book)
    await offlineService.saveToc(7, [])
    await offlineService.saveHighlights(7, [])
    await offlineService.savePage(7, 1, { bookId: 7, pageNum: 1, totalPages: 20, content: 'Page 1' })
    await offlineService.savePageDictionary(7, 2, { sand: { transcription: '', translation: 'песок' } })
    await offlineService.savePage(8, 1, { bookId: 8, pageNum: 1, totalPages: 15, content: 'Other' })
    await offlineService.saveImage(7, 1, new Blob(['12345'], { type: 'image/png' }))
    await offlineService.saveCover(7, new Blob(['123'], { type: 'image/jpeg' }))
    await offlineService.saveTts('mp3_v1_7_Kore_sample', 'QUJD', metadata)
    await offlineService.saveDictionary([
      { id: 1, word: 'a', language: 'en', targetLanguage: 'ru' } as UserDictItem,
      { id: 2, word: 'b', language: 'en', targetLanguage: 'ru' } as UserDictItem,
    ])

    const stats = await offlineService.getCacheStats()
    expect(stats.totalDictionaryWords).toBe(2)
    expect(stats.bookStats[7].cachedPages).toEqual([1])
    expect(stats.bookStats[7].dictPagesCount).toBe(1)
    expect(stats.bookStats[7].imagesCount).toBe(1)
    expect(stats.bookStats[7].ttsCount).toBe(1)
    expect(stats.totalSizeBytes).toBeGreaterThan(0)

    await offlineService.clearBookCache(7)
    expect(await offlineService.getPage(7, 1)).toBeNull()
    expect(await offlineService.getPageDictionary(7, 2)).toBeNull()
    expect(await offlineService.getImage(7, 1)).toBeNull()
    expect(await offlineService.getCover(7)).toBeNull()
    expect(await offlineService.getTtsBlob('mp3_v1_7_Kore_sample')).toBeNull()
    expect(await offlineService.getPage(8, 1)).toEqual({ bookId: 8, pageNum: 1, totalPages: 15, content: 'Other' })
  })

  it('evicts least-recently-used pages when exceeding configured maxCacheBytes quota', async () => {
    const bigContent = 'x'.repeat(300)
    await offlineService.savePage(1, 1, { bookId: 1, pageNum: 1, totalPages: 10, content: bigContent })
    await offlineDb.bookPages.update(['u1', 1, 1], { accessedAt: 1000 })
    await offlineService.savePage(1, 2, { bookId: 1, pageNum: 2, totalPages: 10, content: bigContent })
    await offlineDb.bookPages.update(['u1', 1, 2], { accessedAt: 2000 })

    configureOfflineService({ maxCacheBytes: 600 })
    await offlineService.savePage(1, 3, { bookId: 1, pageNum: 3, totalPages: 10, content: bigContent })

    expect(await offlineService.getPage(1, 1)).toBeNull()
    expect(await offlineService.getPage(1, 3)).not.toBeNull()
  })

  it('reports storage estimate, requests persistent storage, and handles quota/corrupted errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        estimate: vi.fn().mockResolvedValue({ usage: 500, quota: 5000 }),
        persist: vi.fn().mockResolvedValue(true),
      },
    })

    expect(await offlineService.getStorageEstimate()).toEqual({ usage: 500, quota: 5000 })
    expect(await offlineService.requestPersistentStorage()).toBe(true)

    const putSpy = vi.spyOn(offlineDb.books, 'put').mockRejectedValue(new DOMException('quota', 'QuotaExceededError'))
    await offlineService.saveBookInfo(1, { id: 1, title: 'T', createdAt: '2026-01-01' } as Book)
    expect(onQuotaExceededMock).toHaveBeenCalledOnce()
    putSpy.mockRestore()

    const getSpy = vi.spyOn(offlineDb.books, 'get').mockRejectedValueOnce(new Error('corrupted'))
    expect(await offlineService.getBookInfo(1)).toBeNull()
    expect(errorSpy).toHaveBeenCalled()
    getSpy.mockRestore()
    errorSpy.mockRestore()
  })
})
