import type { Book, Highlight, LlmAnalysis, UserDictItem } from '~/01.shared/types/models'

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
  /** v1 clients overwrote data after sending a POST. v2 stores new edits separately. */
  version?: 1 | 2
  legacyConflict?: boolean
  /** Only deliberate edits after starting the POST may overwrite its result. */
  pendingEdits?: Partial<Omit<HighlightCreatePayload['data'], 'bookId' | 'mangaAnchor'>>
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

export interface OutboxPayloads {
  'activity.heartbeat': HeartbeatPayload
  'book.progress': BookProgressPayload
  'dictionary.submitReview': DictionaryReviewPayload
  'dictionary.upsert': DictionaryUpsertPayload
  'dictionary.remove': DictionaryRemovePayload
  'highlights.create': HighlightCreatePayload
  'highlights.update': HighlightUpdatePayload
  'highlights.delete': HighlightDeletePayload
}

export type OutboxMutationType = keyof OutboxPayloads

export type OutboxChange<K extends OutboxMutationType = OutboxMutationType> = {
  [T in K]: { type: T, payload: OutboxPayloads[T] }
}[K]

export type OutboxMutationRecord<K extends OutboxMutationType = OutboxMutationType> = OutboxChange<K> & {
  id?: number
  scope: string
  dedupeKey: string
  idempotencyKey?: string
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
