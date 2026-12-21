import type { InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import type { EntityTable, Table } from 'dexie'
import type {
  Book,
  DictDeck,
  Highlight,
  LlmAnalysis,
  PageDictEntry,
  PagePayload,
  TocItem,
  UserDictItem,
} from '../types/models'
import type { DictionaryPage } from '../types/schemas/dictionary.schema'
import type { TtsCacheMetadata } from '../types/schemas/tts.schema'
import Dexie from 'dexie'

export interface BooksListRecord {
  scope: string
  books: Book[]
  sizeBytes: number
  updatedAt: number
}

export interface BookInfoRecord {
  scope: string
  bookId: number
  info: Book
  sizeBytes: number
  updatedAt: number
  accessedAt: number
}

export interface BookPageRecord {
  scope: string
  bookId: number
  pageNum: number
  payload: PagePayload
  sizeBytes: number
  updatedAt: number
  accessedAt: number
}

export interface BookPageDictRecord {
  scope: string
  bookId: number
  pageNum: number
  targetLang: string
  dict: Record<string, PageDictEntry>
  sizeBytes: number
  updatedAt: number
  accessedAt: number
}

export interface BookTocRecord {
  scope: string
  bookId: number
  toc: TocItem[]
  sizeBytes: number
  updatedAt: number
}

export interface BookHighlightsRecord {
  scope: string
  bookId: number
  highlights: Highlight[]
  sizeBytes: number
  updatedAt: number
}

export interface AnalysisRecord {
  version?: number
  scope: string
  srcLang: string
  targetLang: string
  normalizedText: string
  analysis: LlmAnalysis
  sizeBytes: number
  updatedAt: number
  accessedAt: number
}

export interface DictionaryWordRecord {
  scope: string
  targetLang: string
  language: string
  word: string
  item: UserDictItem
  sizeBytes: number
  updatedAt: number
}

export interface DictionaryPageRecord {
  scope: string
  targetLang: string
  optionsKey: string
  page: DictionaryPage
  sizeBytes: number
  updatedAt: number
}

export interface DictionarySnapshotRecord {
  scope: string
  targetLang: string
  words: UserDictItem[]
  sizeBytes: number
  updatedAt: number
}

export interface DecksRecord {
  targetLang: string
  scope: string
  decks: DictDeck[]
  sizeBytes: number
  updatedAt: number
}

export type MediaBlobKind = 'image' | 'cover' | 'tts'

export interface MediaBlobRecord {
  scope: string
  kind: MediaBlobKind
  bookId: number
  key: string
  data?: ArrayBuffer
  mimeType?: string
  audioBase64?: string
  metadata?: TtsCacheMetadata
  storedInCacheApi: boolean
  sizeBytes: number
  updatedAt: number
  accessedAt: number
}

export type OutboxMutationType
  = | 'activity.heartbeat'
    | 'book.progress'
    | 'dictionary.submitReview'
    | 'dictionary.upsert'
    | 'dictionary.remove'
    | 'highlights.create'
    | 'highlights.update'
    | 'highlights.delete'

export interface HeartbeatPayload {
  section: 'reader' | 'srs' | 'library' | 'other'
  seconds: number
  occurredAt: string
}

export interface BookProgressPayload {
  bookId: number
  data: Partial<Book>
}

export interface DictionaryReviewPayload {
  reviewedAt?: string
  wordId: number
  grade: number
}

export interface DictionaryUpsertPayload {
  targetLang?: string
  item: Partial<UserDictItem>
}

export interface DictionaryRemovePayload {
  targetLang?: string
  word: string
  language: string
}

export interface HighlightCreatePayload {
  tempId: number
  data: {
    bookId: number
    text: string
    color: string
    mangaAnchor?: string | null
    pageNum: number
    chapter?: string | null
    translation?: string | null
    note?: string | null
    analysisData?: LlmAnalysis | null
  }
}

export interface HighlightUpdatePayload {
  id: number
  data: Partial<Highlight>
}

export interface HighlightDeletePayload {
  id: number
}

export type OutboxMutationPayload
  = | HeartbeatPayload
    | BookProgressPayload
    | DictionaryReviewPayload
    | DictionaryUpsertPayload
    | DictionaryRemovePayload
    | HighlightCreatePayload
    | HighlightUpdatePayload
    | HighlightDeletePayload

export interface OutboxMutationRecord {
  id?: number
  scope: string
  type: OutboxMutationType
  dedupeKey: string
  idempotencyKey?: string
  payload: OutboxMutationPayload
  status: 'pending' | 'failed'
  attempts: number
  nextRetryAt: number
  revision?: number
  createStarted?: boolean
  conflictedChange?: boolean
  createCancelled?: boolean
  lastError?: string
  createdAt: number
  updatedAt: number
}

export interface CustomFontRecord {
  family: string
  buffer: ArrayBuffer
  updatedAt: number
}

export interface CachedPluginRecord {
  key: string
  pluginId: string
  manifestUrl: string
  manifest: InsightBookPluginManifest
  remoteEntryUrl: string
  updatedAt: number
}

export class InsightBookOfflineDB extends Dexie {
  learningCache!: Table<{ scope: string, key: string, updatedAt: number, data: unknown }, [string, string]>
  booksList!: Table<BooksListRecord, string>
  books!: Table<BookInfoRecord, [string, number]>
  cacheUsage!: Table<{ scope: string, sizeBytes: number }, string>
  bookPages!: Table<BookPageRecord, [string, number, number]>
  bookPageDicts!: Table<BookPageDictRecord, [string, number, number, string]>
  bookTocs!: Table<BookTocRecord, [string, number]>
  bookHighlights!: Table<BookHighlightsRecord, [string, number]>
  analyses!: Table<AnalysisRecord, [string, string, string, string]>
  dictionaryWords!: Table<DictionaryWordRecord, [string, string, string, string]>
  dictionaryPages!: Table<DictionaryPageRecord, [string, string, string]>
  dictionarySnapshots!: Table<DictionarySnapshotRecord, [string, string]>
  decks!: Table<DecksRecord, [string, string]>
  mediaBlobs!: Table<MediaBlobRecord, [string, MediaBlobKind, number, string]>
  outboxMutations!: EntityTable<OutboxMutationRecord, 'id'>
  customFonts!: Table<CustomFontRecord, string>
  cachedPlugins!: Table<CachedPluginRecord, string>

  constructor(name = 'InsightBookOfflineV2') {
    super(name)
    this.version(1).stores({
      booksList: 'scope',
      books: '[scope+bookId], scope, [scope+updatedAt], [scope+accessedAt]',
      bookPages: '[scope+bookId+pageNum], scope, [scope+bookId], [scope+accessedAt]',
      bookPageDicts: '[scope+bookId+pageNum+targetLang], scope, [scope+bookId], [scope+accessedAt]',
      bookTocs: '[scope+bookId], scope, [scope+bookId]',
      bookHighlights: '[scope+bookId], scope, [scope+bookId]',
      analyses: '[scope+srcLang+targetLang+normalizedText], scope, [scope+accessedAt]',
      dictionaryWords: '[scope+targetLang+language+word], scope, [scope+targetLang], [scope+targetLang+word]',
      dictionaryPages: '[scope+targetLang+optionsKey], scope, [scope+targetLang]',
      dictionarySnapshots: '[scope+targetLang], scope',
      decks: 'scope',
      mediaBlobs: '[scope+kind+bookId+key], scope, [scope+kind], [scope+bookId], [scope+kind+bookId], [scope+accessedAt]',
      outboxMutations: '++id, scope, [scope+status], [scope+dedupeKey], createdAt',
      customFonts: 'family',
      cachedPlugins: 'key, pluginId',
    })
    this.version(2).stores({ cacheImports: 'name' })
    this.version(3).stores({ cacheImports: null })
    // The old snapshot has no target language. It can only be refreshed from the server.
    this.version(4).stores({ decks: null })
    this.version(5).stores({ decks: '[scope+targetLang], scope' })
    this.version(6).stores({ cacheUsage: 'scope' })
    this.version(7).stores({ learningCache: '[scope+key], scope, [scope+updatedAt]' })
  }
}

export const offlineDb = new InsightBookOfflineDB()

/**
 * Estimates serialized storage footprint in bytes without throwing on Blobs or
 * unexpected non-JSON values.
 */
export function estimateValueBytes(value: unknown): number {
  if (value instanceof Blob)
    return value.size

  if (value instanceof ArrayBuffer)
    return value.byteLength

  if (typeof value === 'string')
    return value.length * 2

  try {
    return JSON.stringify(value)?.length ?? 0
  }
  catch {
    return 0
  }
}

/**
 * Clones plain DTOs cleanly before persisting into IndexedDB so Vue reactive
 * proxies never cause `DataCloneError`.
 */
export function cloneForStorage<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * Extracts `bookId` from versioned (`mp3_v1_<bookId>_<voice>_<text>`) TTS cache keys.
 * Returns `0` for generic TTS.
 */
export function extractTtsBookId(hashKey: string): number {
  const versionedMatch = /^mp3_v\d+_(\d+)_/.exec(hashKey)

  return versionedMatch ? Number(versionedMatch[1]) : 0
}
