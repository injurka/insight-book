import type { ImportCsvRequest, WordSelection } from '@injurka/insight-book-contracts'
import type {
  CatalogDeck,
  CatalogWord,
  DictDeck,
  DictionaryWordSave,
  GeneratedWordExamples,
  PromptItem,
  UserDictItem,
  WordAutoFillResponse,
} from '~/01.shared/types/models'
import type { ApiRequestOptions } from '~/01.shared/types/requests'
import type { BookDeckDraft, BookDeckWord } from '~/01.shared/types/schemas/book-deck.schema'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'

export interface IDictionaryRepository {
  openBookDeck: (bookId: number, restart?: boolean) => Promise<BookDeckDraft>
  generateBookDeckWord: (id: string, word: string, regenerate?: boolean, signal?: AbortSignal) => Promise<BookDeckWord>
  saveBookDeck: (id: string, name: string, words: string[], updateExisting: boolean) => Promise<{ deckId: number }>

  candidates: (language: string, characters: string) => Promise<{ id: number, word: string }[]>
  page: (options: DictionaryPageOptions, requestOptions?: ApiRequestOptions) => Promise<DictionaryPage>
  list: () => Promise<UserDictItem[]>
  remove: (word: string, language: string) => Promise<{ success: boolean }>
  saveLocalDictionary: (words: UserDictItem[]) => Promise<void>

  getDecks: () => Promise<DictDeck[]>
  createDeck: (data: { name: string, language: string }) => Promise<DictDeck>
  updateDeck: (id: number, data: { name: string }) => Promise<{ success: boolean }>
  deleteDeck: (id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive') => Promise<{ success: boolean }>
  saveLocalDecks: (decks: DictDeck[]) => Promise<void>

  bulkDelete: (ids: WordSelection) => Promise<{ success: boolean }>
  bulkMove: (ids: WordSelection, deckIds: number[]) => Promise<{ success: boolean }>
  getReviewQueue: (opts: { lang: string, mode: 'srs' | 'random' | 'deep_dive' | 'cram' | 'match', deckId?: (number | 'all' | 'none')[] | number | 'all' | 'none', difficulty?: string }) => Promise<UserDictItem[]>
  get: (word: string, language?: string) => Promise<UserDictItem>
  upsert: (item: DictionaryWordSave) => Promise<{ success: boolean }>
  autoFillWord: (word: string, lang: string) => Promise<WordAutoFillResponse>
  generateExamples: (word: string, lang: string) => Promise<GeneratedWordExamples>
  generateDeepDive: (word: string, lang: string, mode: 'collocations' | 'radicals') => Promise<unknown>
  submitReview: (id: number, grade: number) => Promise<{ success: boolean }>
  importCsv: (data: ImportCsvRequest) => Promise<{ success: boolean }>
  catalog: () => Promise<CatalogDeck[]>
  catalogWords: (deckId: number) => Promise<CatalogWord[]>
  cloneCatalog: (id: number) => Promise<{ success: boolean, deckId: number }>
  chat: (payload: { word: string, language: string, customPromptId?: number, userPromptText?: string }) => Promise<{ response: string }>
  promptsList: () => Promise<PromptItem[]>
  promptsCreate: (payload: { name: string, prompt: string }) => Promise<PromptItem>
  promptsUpdate: (id: number, payload: { name?: string, prompt?: string }) => Promise<PromptItem>
  promptsDelete: (id: number) => Promise<{ success: boolean }>
  checkPronunciation: (word: string, lang: string, audioBlob: Blob) => Promise<{ score: number, heardText: string, heardPhonetic?: string, mistakeAnalysis?: string }>
}
