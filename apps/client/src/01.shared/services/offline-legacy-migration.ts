import type { Table } from 'dexie'
import type { Book, DictDeck, Highlight, LlmAnalysis, PageDictEntry, PagePayload, TocItem, UserDictItem } from '../types/models'
import type { DictionaryPage } from '../types/schemas/dictionary.schema'
import type { CachedPluginRecord, InsightBookOfflineDB } from './offline-db'
import Dexie from 'dexie'
import { z } from 'zod'
import { StoredTtsSchema, unknownTtsMetadata } from '../lib/tts-cache'

const batchSize = 32
const sources = [
  { database: 'InsightBook', store: 'offline_cache' },
  { database: 'insight_book_plugins', store: 'cached_plugins' },
]

function openLegacyDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name)
    let missing = false

    // Avoid creating an empty legacy database on a fresh install.
    request.onupgradeneeded = () => {
      missing = true
      request.transaction?.abort()
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => missing ? resolve(null) : reject(request.error)
  })
}

function readBatch(database: IDBDatabase, storeName: string, lastKey?: string): Promise<[string, unknown][]> {
  return new Promise((resolve, reject) => {
    const query = lastKey === undefined ? undefined : IDBKeyRange.lowerBound(lastKey, true)
    const transaction = database.transaction(storeName, 'readonly')
    const store = transaction.objectStore(storeName)
    const keys = store.getAllKeys(query, batchSize)
    const values: IDBRequest<unknown[]> = store.getAll(query, batchSize)

    transaction.onabort = () => reject(transaction.error)
    transaction.oncomplete = () => resolve(keys.result.flatMap((key, index) =>
      typeof key === 'string' ? [[key, values.result[index]] as [string, unknown]] : []))
  })
}

interface MigrationHelpers {
  estimateValueBytes: (value: unknown) => number
  extractTtsBookId: (key: string) => number
}

async function copyIfMissing<T, Key>(table: Table<T, Key>, key: NoInfer<Key>, value: NoInfer<T>): Promise<void> {
  if (await table.get(key) === undefined)
    await table.add(value)
}

interface LegacyCacheMeta {
  scope: string
  updatedAt: number
  sizeBytes: number
}

interface LegacyMedia {
  buffer: ArrayBuffer
  type: string
}

const encodedBlobSchema = z.object({
  __local_forage_encoded_blob: z.literal(true),
  data: z.string(),
  type: z.string().optional(),
})

function asBlob(value: unknown): Blob | undefined {
  if (value instanceof Blob)
    return value

  const encoded = encodedBlobSchema.safeParse(value)

  if (!encoded.success)
    return

  try {
    const { data, type } = encoded.data

    return new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], { type })
  }
  catch {}
}

type ImportTables = Pick<InsightBookOfflineDB, | 'booksList'
  | 'books'
  | 'bookPages'
  | 'bookPageDicts'
  | 'bookTocs'
  | 'bookHighlights'
  | 'analyses'
  | 'dictionaryWords'
  | 'dictionaryPages'
  | 'dictionarySnapshots'
  | 'decks'
  | 'mediaBlobs'
  | 'customFonts'
  | 'cachedPlugins'>

async function copyLegacyRecord(
  db: ImportTables,
  key: string,
  value: unknown,
  media: LegacyMedia | undefined,
  helpers: MigrationHelpers,
): Promise<void> {
  const updatedAt = Date.now()

  if (key.startsWith('user_font_') && value instanceof ArrayBuffer) {
    const family = key.slice('user_font_'.length)
    await copyIfMissing(db.customFonts, family, { family, buffer: value, updatedAt })

    return
  }

  const identity = /^(u[1-9]\d*)_(.+)$/s.exec(key)

  if (!identity || value === null || value === undefined)
    return

  const [, scope, entry] = identity
  const base = { scope, updatedAt, sizeBytes: helpers.estimateValueBytes(value) }

  if (entry.startsWith('dictionary_')) {
    await copyLegacyDictionaryRecord(
      db,
      entry,
      value,
      base,
    )
  }
  else if (entry.startsWith('tts_')) {
    await copyLegacyTts(
      db,
      entry.slice(4),
      value,
      base,
      helpers.extractTtsBookId,
    )
  }
  else if (media) {
    await copyLegacyImage(
      db,
      entry,
      media,
      base,
    )
  }
  else {
    await copyLegacyTextRecord(
      db,
      entry,
      value,
      base,
    )
  }
}

async function copyLegacyTextRecord(
  db: ImportTables,
  key: string,
  value: unknown,
  base: LegacyCacheMeta,
): Promise<void> {
  if (typeof value !== 'object' || value === null)
    return

  const { scope } = base
  const access = { ...base, accessedAt: base.updatedAt }
  const page = /^book_(\d+)_page_(\d+)(?:_dict_([^_]+))?$/.exec(key)

  if (page) {
    const [, id, number, language] = page
    const bookId = Number(id)
    const pageNum = Number(number)

    if (language) {
      await copyIfMissing(db.bookPageDicts, [scope, bookId, pageNum, language], {
        ...access,
        bookId,
        pageNum,
        targetLang: language,
        dict: value as Record<string, PageDictEntry>,
      })
    }
    else {
      await copyIfMissing(db.bookPages, [scope, bookId, pageNum], {
        ...access,
        bookId,
        pageNum,
        payload: value as PagePayload,
      })
    }

    return
  }

  const bookRecord = /^book_(info|toc|highlights)_(\d+)$/.exec(key)

  if (bookRecord) {
    await copyLegacyBookRecord(
      db,
      bookRecord,
      value,
      base,
    )

    return
  }

  if (key === 'library_books_list' && Array.isArray(value)) {
    await copyIfMissing(db.booksList, scope, { ...base, books: value as Book[] })

    return
  }

  const analysis = /^analysis_([^_]+)_([^_]+)_(.+)$/s.exec(key)

  if (analysis) {
    const [, srcLang, targetLang, normalizedText] = analysis
    await copyIfMissing(db.analyses, [scope, srcLang, targetLang, normalizedText], {
      ...access,
      srcLang,
      targetLang,
      normalizedText,
      analysis: value as LlmAnalysis,
    })
  }
}

async function copyLegacyBookRecord(
  db: ImportTables,
  match: RegExpExecArray,
  value: object,
  base: LegacyCacheMeta,
): Promise<void> {
  const [, kind, id] = match
  const bookId = Number(id)
  const key: [string, number] = [base.scope, bookId]

  if (kind === 'info')
    await copyIfMissing(db.books, key, { ...base, bookId, info: value as Book, accessedAt: base.updatedAt })
  else if (kind === 'toc' && Array.isArray(value))
    await copyIfMissing(db.bookTocs, key, { ...base, bookId, toc: value as TocItem[] })
  else if (kind === 'highlights' && Array.isArray(value))
    await copyIfMissing(db.bookHighlights, key, { ...base, bookId, highlights: value as Highlight[] })
}

async function copyLegacyImage(
  db: ImportTables,
  key: string,
  media: LegacyMedia,
  base: LegacyCacheMeta,
): Promise<void> {
  const image = /^(image|cover)_(\d+)(?:_(\d+))?$/.exec(key)

  if (!image)
    return

  const [, kind, id, number] = image
  const bookId = Number(id)
  const mediaKind = kind === 'image' ? 'image' : 'cover'
  const mediaKey = number ?? 'cover'
  await copyIfMissing(db.mediaBlobs, [base.scope, mediaKind, bookId, mediaKey], {
    ...base,
    kind: mediaKind,
    bookId,
    key: mediaKey,
    data: media.buffer,
    mimeType: media.type || 'image/webp',
    storedInCacheApi: false,
    sizeBytes: media.buffer.byteLength,
    accessedAt: base.updatedAt,
  })
}

async function copyLegacyTts(
  db: ImportTables,
  key: string,
  value: unknown,
  base: LegacyCacheMeta,
  extractBookId: MigrationHelpers['extractTtsBookId'],
): Promise<void> {
  const result = StoredTtsSchema.safeParse(value)

  if (!result.success)
    return

  const bookId = extractBookId(key)
  const { audioBase64, cache } = result.data
  await copyIfMissing(db.mediaBlobs, [base.scope, 'tts', bookId, key], {
    ...base,
    kind: 'tts',
    bookId,
    key,
    audioBase64,
    metadata: cache ?? unknownTtsMetadata(),
    storedInCacheApi: false,
    sizeBytes: Math.ceil(audioBase64.length * 3 / 4),
    accessedAt: base.updatedAt,
  })
}

async function copyLegacyDictionaryRecord(
  db: ImportTables,
  key: string,
  value: unknown,
  base: LegacyCacheMeta,
): Promise<void> {
  if (typeof value !== 'object' || value === null)
    return

  const { scope } = base
  const page = /^dictionary_page_([^_]+)_(\{.*\})$/s.exec(key)

  if (page) {
    const [, targetLang, optionsKey] = page
    await copyIfMissing(db.dictionaryPages, [scope, targetLang, optionsKey], {
      ...base,
      targetLang,
      optionsKey,
      page: value as DictionaryPage,
    })

    return
  }

  if (key.startsWith('dictionary_word_')) {
    const item = value as UserDictItem

    if (typeof item.word === 'string' && typeof item.language === 'string') {
      const targetLang = item.targetLanguage || 'ru'
      await copyIfMissing(db.dictionaryWords, [scope, targetLang, item.language, item.word], {
        ...base,
        targetLang,
        language: item.language,
        word: item.word,
        item,
      })
    }

    return
  }

  if (Array.isArray(value)) {
    await copyLegacyDictionaryLists(
      db,
      key,
      value,
      base,
    )
  }
}

async function copyLegacyDictionaryLists(
  db: ImportTables,
  key: string,
  value: unknown[],
  base: LegacyCacheMeta,
): Promise<void> {
  const snapshot = /^dictionary_words(?:_([^_]+))?$/.exec(key)

  if (!snapshot) {
    if (/^dictionary_decks(?:_[^_]+)?$/.test(key))
      await copyIfMissing(db.decks, base.scope, { ...base, decks: value as DictDeck[] })

    return
  }

  const groups = new Map<string, UserDictItem[]>()

  const cachedWords = value.filter((item): item is UserDictItem => item !== null && typeof item === 'object')

  for (const item of cachedWords) {
    const targetLang = snapshot[1] ?? item.targetLanguage ?? 'ru'
    const group = groups.get(targetLang)

    if (group)
      group.push(item)
    else
      groups.set(targetLang, [item])
  }

  if (groups.size === 0)
    groups.set(snapshot[1] ?? 'ru', [])

  for (const [targetLang, words] of groups)
    await copyIfMissing(db.dictionarySnapshots, [base.scope, targetLang], { ...base, targetLang, words })
}

async function copyLegacyPlugins(db: ImportTables, key: string, value: unknown): Promise<void> {
  if (typeof value !== 'object' || value === null)
    return

  const record = value as Omit<CachedPluginRecord, 'key'>

  if (
    typeof record.pluginId === 'string' && typeof record.manifestUrl === 'string'
    && typeof record.remoteEntryUrl === 'string' && typeof record.updatedAt === 'number' && record.manifest
  ) {
    await copyIfMissing(db.cachedPlugins, key, { ...record, key })
  }
}

async function migrateSource(
  db: InsightBookOfflineDB,
  name: string,
  store: string,
  helpers: MigrationHelpers,
): Promise<void> {
  let state = await db.cacheImports.get(name)

  if (state?.complete)
    return

  const legacy = await openLegacyDatabase(name)
  const hasStore = legacy && legacy.objectStoreNames.contains(store)

  try {
    while (!state?.complete) {
      const cursor = state?.lastKey
      const batch = hasStore ? await readBatch(legacy, store, cursor) : []
      await importBatch(
        db,
        name,
        cursor,
        batch,
        helpers,
      )
      state = await db.cacheImports.get(name)
    }
  }
  finally {
    legacy?.close()
  }
}

async function importBatch(
  db: InsightBookOfflineDB,
  name: string,
  cursor: string | undefined,
  batch: [string, unknown][],
  helpers: MigrationHelpers,
): Promise<void> {
  const entries = await Promise.all(batch.map(async ([key, value]) => {
    const blob = asBlob(value)
    const media = blob && { buffer: await blob.arrayBuffer(), type: blob.type }

    return { key, value, media }
  }))
  const lastKey = batch.at(-1)?.[0]
  const complete = batch.length < batchSize

  await db.transaction('rw', db.tables, async (tx) => {
    const current = await tx.cacheImports.get(name)

    if (current?.complete || current?.lastKey !== cursor)
      return

    // Ignored legacy keys can leave a batch without a queued IndexedDB request.
    await Dexie.waitFor((async () => {
      for (const { key, value, media } of entries) {
        if (name === 'InsightBook') {
          await copyLegacyRecord(
            tx,
            key,
            value,
            media,
            helpers,
          )
        }
        else {
          await copyLegacyPlugins(tx, key, value)
        }
      }
    })())

    await tx.cacheImports.put({ name, lastKey, complete })
  })
}

export async function migrateLegacyOfflineCache(db: InsightBookOfflineDB, helpers: MigrationHelpers): Promise<void> {
  if (typeof indexedDB === 'undefined')
    return

  for (const { database, store } of sources) {
    await migrateSource(
      db,
      database,
      store,
      helpers,
    )
  }
}
