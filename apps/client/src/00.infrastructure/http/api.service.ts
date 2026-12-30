import type { ImportCsvRequest, WordAnalysisFeedbackReason, WordAnalysisFeedbackTarget, WordAnalysisVote, WordSelection } from '@injurka/insight-book-contracts'
import type { ApiRequestOptions, SentenceAnalysisRefreshOptions } from './api-client'
import type {
  AuthLoginDto,
  AuthRegisterDto,
  AuthSendCodeDto,
  Book,
  BookStats,
  BookUpdate,
  CatalogDeck,
  CatalogPluginRecord,
  CatalogWord,
  DictDeck,
  DictionaryWordSave,
  GeneratedWordExamples,
  Highlight,
  LlmAnalysis,
  PageDictEntry,
  PagePayload,
  PromptItem,
  SubscriptionTier,
  TocItem,
  UploadProgress,
  UserData,
  UserDictItem,
  UserPluginRecord,
  WordAutoFillResponse,
} from '~/01.shared/types/models'
import type { DictionaryPage, DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import type { TtsResult } from '~/01.shared/types/schemas/tts.schema'
import { ANALYSIS_CACHE_VERSION } from '@injurka/insight-book-contracts'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import { getApiEndpointUrl, isTauri } from '~/01.shared/lib/env'
import { getMediaUrl } from '~/01.shared/lib/helpers'
import { fetchWithSession, getAuthSessionManager, providers, request, REQUEST_TIMEOUT_MS } from './api-client'

export type { ApiProviders, ApiRequestOptions, CustomLlmConfig, SentenceAnalysisRefreshOptions } from './api-client'
export { BASE_API_URL, configureApi, getAuthSessionManager, request } from './api-client'

const BOOK_UPLOAD_TIMEOUT_MS = 4 * 60_000
const BOOK_DELETE_TIMEOUT_MS = 4 * 60_000
const PLUGIN_UPLOAD_TIMEOUT_MS = 10 * 60_000

async function loginSession(path: 'login' | 'register', data: AuthLoginDto | AuthRegisterDto): Promise<unknown> {
  return request(`/api/auth/session/${path}`, { method: 'POST', body: JSON.stringify(data), silentErrors: true })
}

async function retryTransfer<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    }
    catch (error) {
      const status = (error as { status?: number })?.status

      if (attempt >= 3 || (status && status < 500 && status !== 408))
        throw error

      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt))
    }
  }
}

async function sendArchive(file: File, report?: (progress: UploadProgress) => void) {
  const { jobId, chunkSize } = await request<{ jobId: string, chunkSize: number }>('/api/books/upload/start', {
    method: 'POST',
    body: { filename: file.name, size: file.size },
  })

  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0)
    throw new Error('Invalid upload chunk size')

  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const part = file.slice(offset, offset + chunkSize)
    const body = new FormData()
    body.append('file', part, 'part.bin')
    await retryTransfer(() => request(`/api/books/upload/${encodeURIComponent(jobId)}/chunk`, {
      method: 'POST',
      query: { offset },
      body,
      timeout: BOOK_UPLOAD_TIMEOUT_MS,
      onUploadProgress: ({ loaded, total }: UploadProgress) => {
        const bytes = total ? Math.floor(part.size * loaded / total) : Math.min(part.size, loaded)
        report?.({ loaded: offset + bytes, total: file.size })
      },
    }))
    report?.({ loaded: offset + part.size, total: file.size })
  }

  return { jobId, saved: 0, total: 0 }
}

export const api = {
  auth: {
    login: async (data: AuthLoginDto) => loginSession('login', data),
    logout: async () => getAuthSessionManager().logout(),
    restoreSession: async (options?: { force?: boolean }) => getAuthSessionManager().restoreSession(options),
    discardSession: (value: unknown) => getAuthSessionManager().discard(value),
    sendCode: async (data: AuthSendCodeDto) => request<{ success: boolean, message: string }>('/api/auth/send-code', { method: 'POST', body: JSON.stringify(data) }),
    register: async (data: AuthRegisterDto) => loginSession('register', data),
    me: async () => request<{ user: UserData | null, mode: string }>('/api/auth/me', {
      silentErrors: true,
      headers: {
        'Cache-Control': 'no-cache, no-store',
        'Pragma': 'no-cache',
      },
    }),
    startYandexAuth: async (data: { session: 'web' | 'desktop', lang: string }, options?: ApiRequestOptions) =>
      request<{ sessionId: string, pollSecret: string, redirectUrl: string }>('/api/auth/yandex/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: options?.signal,
        silentErrors: true,
      }),
    startYandexLink: async (data: { sessionId?: string, mode?: 'desktop' | 'web', locale: string }, options?: ApiRequestOptions) =>
      request<{ redirectUrl: string, sessionId?: string, pollSecret?: string }>('/api/auth/yandex/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: options?.signal,
        silentErrors: true,
      }),
    oauthStatus: async (sessionId: string, options?: ApiRequestOptions & { pollSecret?: string }) => request<unknown>(`/api/auth/status?session_id=${encodeURIComponent(sessionId)}`, {
      timeout: REQUEST_TIMEOUT_MS,
      retry: 0,
      silentErrors: true,
      signal: options?.signal,
      headers: {
        'Cache-Control': 'no-cache, no-store',
        'Pragma': 'no-cache',
        ...(options?.pollSecret ? { 'X-OAuth-Poll-Secret': options.pollSecret } : {}),
      },
    }),
    updateAvatar: async (file: File) => {
      const fd = new FormData()
      fd.append('file', file)

      return request<{ success: boolean, avatarUrl: string }>('/api/auth/me/avatar', {
        method: 'PATCH',
        body: fd,
      })
    },
    updateUsername: async (username: string) => request<{ success: boolean, username: string }>('/api/auth/me/username', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    }),
    unlinkProvider: async (provider: string, password?: string) => request<{ success: boolean, user: UserData }>('/api/auth/unlink-provider', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, password }),
    }),
  },
  books: {
    list: async (signal?: AbortSignal) => request<Book[]>('/api/books', { signal }),
    getPublic: async (query: string, options?: ApiRequestOptions) => request<{ data: Book[], languages?: string[], total: number, page: number, limit: number }>(`/api/books/public?${query}`, { signal: options?.signal }),

    getInfo: async (id: number, options?: ApiRequestOptions) => request<Book>(`/api/books/${id}/info`, { signal: options?.signal, cache: 'no-store' }),
    getSentenceCoverage: async (id: number, signal?: AbortSignal) =>
      request<unknown>(`/api/books/${id}/sentence-coverage`, { signal, silentErrors: true }),

    getAllCacheAll: async (bookId: number, targetLang?: string) => {
      const targetLanguage = targetLang || providers.getAppLanguage() || 'ru'

      return request<{ results: { sentence: string, analysis: LlmAnalysis }[] }>(`/api/books/${bookId}/cache-all?targetLang=${encodeURIComponent(targetLanguage)}`)
    },

    startReading: async (id: number) => request<{ success: boolean }>(`/api/books/${id}/start`, { method: 'POST' }),

    suggestMetadata: (id: number) => request<unknown>(`/api/books/${id}/suggest-metadata`, {
      method: 'POST',
      retry: 0,
      timeout: 90000,
      withLlm: true,
    }),

    updateInfo: async (id: number, data: BookUpdate) =>
      request<{ success: boolean }>(`/api/books/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),

    analyzeBook: async (id: number) => request<{ success: boolean, stats: Book['stats'] }>(`/api/books/${id}/analyze-book`, { method: 'POST', withLlm: true }),

    analyzeVocabulary: async (id: number) => request<{ success: boolean, lexicalStats: Pick<BookStats, 'posDistribution' | 'topWords' | 'lexicalDiversity' | 'totalWords' | 'totalSentences'> }>(`/api/books/${id}/analyze-vocabulary`, { method: 'POST', withLlm: true }),

    updateCover: async (id: number, file: File) => {
      const fd = new FormData()
      fd.append('file', file)

      return request<{ success: boolean, coverUrl: string }>(`/api/books/${id}/cover`, {
        method: 'PATCH',
        body: fd,
      })
    },

    updateStats: async (id: number, data: Partial<BookStats>) =>
      request<{ success: boolean, stats: BookStats }>(`/api/books/${id}/stats`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),

    upload: async (file: File, onUploadProgress?: (progress: UploadProgress) => void) => {
      const fd = new FormData()
      fd.append('file', file)

      type UploadResult = { success: boolean, book: Book } | { jobId: string, saved: number, total: number }
      const archive = /\.(?:cbz|cbr|rar|zip)$/i.test(file.name) && !/\.fb2\.zip$/i.test(file.name)
      let result: UploadResult = archive
        ? await sendArchive(file, onUploadProgress)
        : await request<UploadResult>('/api/books/upload', {
            query: { background: '1' },
            method: 'POST',
            body: fd,
            onUploadProgress,
            timeout: 15 * 60_000,
          })

      while (result && 'jobId' in result) {
        const { jobId, saved, total } = result
        onUploadProgress?.({ loaded: file.size, total: file.size, pages: { saved, total } })
        await new Promise(resolve => setTimeout(resolve, 1500))
        result = await retryTransfer(() => request<UploadResult>(`/api/books/upload/${encodeURIComponent(jobId)}`, { cache: 'no-store' }))
      }

      return result
    },

    createCustomBook: async (data: { title: string, author?: string | null, language: string, type: string, requestId?: string }) =>
      request<{ success: boolean, book: Book }>('/api/books/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(data.requestId && { 'Idempotency-Key': data.requestId }) },
        body: JSON.stringify(data),
      }),

    appendMangaChapter: async (id: number, fd: FormData) =>
      request<{ success: boolean, book: Book }>(`/api/books/${id}/manga-chapter`, {
        method: 'POST',
        body: fd,
        headers: fd.has('requestId') ? { 'Idempotency-Key': String(fd.get('requestId')) } : {},
        timeout: BOOK_UPLOAD_TIMEOUT_MS,
        retry: 0,
      }),

    delete: async (id: number) => request<{ success: boolean }>(`/api/books/${id}`, {
      method: 'DELETE',
      // Large manga/book folders are removed from object storage before the response.
      timeout: BOOK_DELETE_TIMEOUT_MS,
      retry: 0,
    }),

    getToc: async (bookId: number, signal?: AbortSignal) => request<TocItem[]>(`/api/books/${bookId}/toc`, { cache: 'no-store', signal }),

    getPage: async (
      bookId: number,
      page: number,
      isSync?: boolean,
      options?: ApiRequestOptions,
    ) =>
      request<PagePayload>(`/api/books/${bookId}/page/${page}${isSync ? '?sync=true' : ''}`, { signal: options?.signal, cache: 'no-store' }),

    getMangaOcr: (
      id: number,
      page: number,
      signal: AbortSignal,
      refresh = false,
    ) =>
      request<Pick<PagePayload, 'ocrVersion' | 'ocrBlocks'>>(`/api/books/${id}/page/${page}/ocr${refresh ? '?refresh=true' : ''}`, {
        method: 'POST',
        signal,
        timeout: 360_000,
        retry: 0,
        silentErrors: true,
      }),

    confirmMangaRead: (id: number, page: number) =>
      request(`/api/books/${id}/page/${page}/read`, { method: 'POST', retry: 0, silentErrors: true }),

    getPageDict: async (bookId: number, page: number, signal?: AbortSignal) => {
      const targetLanguage = providers.getAppLanguage() || 'ru'

      return request<{ pageDictionary: Record<string, PageDictEntry> }>(`/api/books/${bookId}/page/${page}/dict?targetLang=${encodeURIComponent(targetLanguage)}`, { signal, cache: 'no-store' })
    },

    lookupWord: async (
      bookId: number,
      word: string,
      signal?: AbortSignal,
      language?: string,
    ) => {
      const targetLanguage = providers.getAppLanguage() || 'ru'
      const langParam = language ? `&language=${encodeURIComponent(language)}` : ''
      const url = bookId
        ? `/api/books/${bookId}/word/${encodeURIComponent(word)}?targetLang=${encodeURIComponent(targetLanguage)}${langParam}`
        : `/api/dictionary/${encodeURIComponent(word)}?targetLang=${encodeURIComponent(targetLanguage)}${langParam}`

      return request<{ transcription: string, translation: string, isUserDict?: boolean }>(url, { signal, silentErrors: true })
    },

    checkCache: async (
      bookId: number,
      items: { text: string, type: 'sentence' | 'word' }[],
      language: string,
      signal?: AbortSignal,
    ) => {
      const targetLanguage = providers.getAppLanguage() || 'ru'

      return request<{ results: { sentence: string, analysis: LlmAnalysis }[] }>(`/api/books/${bookId}/cache-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, language, targetLanguage, version: ANALYSIS_CACHE_VERSION }),
        signal,
      })
    },

    analyzeBatch: async (
      bookId: number,
      items: { id: string, sentence: string, context?: string, type?: 'sentence' | 'word' }[],
      language: string,
      signal?: AbortSignal,
    ) => {
      const targetLanguage = providers.getAppLanguage() || 'ru'

      return request<{ results: { id: string, analysis: LlmAnalysis }[] }>(`/api/books/${bookId}/analyze-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, language, targetLanguage }),
        signal,
        withLlm: true,
      })
    },

    analyze: async (
      bookId: number,
      sentence: string,
      language: string,
      context?: string,
      signal?: AbortSignal,
      type: 'sentence' | 'word' = 'sentence',
      refresh?: SentenceAnalysisRefreshOptions,
    ) => {
      const targetLanguage = refresh?.targetLanguage || providers.getAppLanguage() || 'ru'
      const url = bookId ? `/api/books/${bookId}/analyze` : '/api/llm/analyze'

      return request<LlmAnalysis>(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sentence,
          language,
          context,
          targetLanguage,
          type,
          refresh: refresh ? true : undefined,
        }),
        signal,
        withLlm: true,
        ...(refresh && { timeout: 125_000, retry: 0, silentErrors: true }),
      })
    },

    generateTts: async (
      bookId: number,
      text: string,
      voice?: string,
      signal?: AbortSignal,
      forceCacheBypass?: boolean,
    ) =>
      request<TtsResult>(`/api/books/${bookId}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, forceCacheBypass }),
        signal,
      }),

    fetchImageBlob: async (path: string, options?: ApiRequestOptions) => {
      // Защищённые страницы книг/манги (/api/books/...) требуют авторизации и идут на API, не на публичный CDN.
      if (path.startsWith('/api/books/')) {
        const apiUrl = getApiEndpointUrl(path as `/api/books/${string}`)
        const timeout = AbortSignal.timeout(60_000)
        const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
        const res = await fetchWithSession(apiUrl, { signal })

        if (!res.ok)
          throw new Error(`Failed to fetch image: ${res.statusText}`)

        return res.blob()
      }

      const url = getMediaUrl(path)

      // Публичные обложки/аватары (/api/uploads/covers|avatars/*) отдаются BunnyCDN edge,
      // который не разрешает кастомные заголовки в CORS (allow-headers без authorization).
      const fetchImplementation = isTauri ? tauriFetch : globalThis.fetch
      const res = await fetchImplementation(url, options?.signal ? { signal: options.signal } : undefined)

      if (!res.ok)
        throw new Error(`Failed to fetch image: ${res.statusText}`)

      return res.blob()
    },
  },

  tts: {
    generate: async (
      text: string,
      voice?: string,
      signal?: AbortSignal,
      forceCacheBypass?: boolean,
    ) =>
      request<TtsResult>(`/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, forceCacheBypass }),
        signal,
      }),

    transcribe: async (audioBlob: Blob, language?: string, signal?: AbortSignal) => {
      const fd = new FormData()
      fd.append('audio', audioBlob, 'speech.webm')

      if (language)
        fd.append('language', language)

      return request<{ text: string }>('/api/tts/transcribe', {
        method: 'POST',
        body: fd,
        withLlm: true,
        signal,
      })
    },
  },

  dictionary: {
    openBookDeck: (bookId: number, restart = false) => request<unknown>('/api/dictionary/book-deck/open', {
      method: 'POST',
      body: JSON.stringify({ bookId, restart }),
      headers: { 'Content-Type': 'application/json' },
      timeout: 300000,
      retry: 0,
    }),
    generateBookDeckWord: (
      id: string,
      word: string,
      regenerate = false,
      signal?: AbortSignal,
    ) => request<unknown>(`/api/dictionary/book-deck/${id}/generate`, {
      method: 'POST',
      body: JSON.stringify({ word, regenerate }),
      headers: { 'Content-Type': 'application/json' },
      withLlm: true,
      timeout: 180000,
      retry: 0,
      silentErrors: true,
      signal,
    }),
    saveBookDeck: (
      id: string,
      name: string,
      words: string[],
      updateExisting: boolean,
    ) => request<{ deckId: number }>(`/api/dictionary/book-deck/${id}/save`, {
      method: 'POST',
      body: JSON.stringify({ name, words, updateExisting }),
      headers: { 'Content-Type': 'application/json' },
      timeout: 300000,
      retry: 0,
    }),
    candidates: (language: string, characters: string) => request<{ id: number, word: string }[]>('/api/dictionary/character-candidates', {
      method: 'POST',
      body: JSON.stringify({ language, characters }),
    }),
    page: async (options: DictionaryPageOptions, requestOptions?: ApiRequestOptions) =>
      request<DictionaryPage>('/api/dictionary/page', { query: options, signal: requestOptions?.signal }),
    list: async () => request<UserDictItem[]>('/api/dictionary'),

    decks: async (targetLang?: string) => request<DictDeck[]>('/api/dictionary/decks', { query: targetLang ? { targetLang } : {} }),
    createDeck: async (data: { name: string, language: string }) =>
      request<DictDeck>('/api/dictionary/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    updateDeck: async (id: number, data: { name: string }) =>
      request<{ success: boolean }>(`/api/dictionary/decks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    deleteDeck: async (id: number, mode: 'keep' | 'delete_all' | 'delete_exclusive' = 'keep') =>
      request<{ success: boolean }>(`/api/dictionary/decks/${id}?mode=${mode}`, { method: 'DELETE' }),

    get: async (word: string, language?: string) => request<UserDictItem>(`/api/dictionary/${encodeURIComponent(word)}`, { query: { language }, silentErrors: true }),
    upsert: async (item: DictionaryWordSave, options?: { idempotencyKey?: string, targetLang?: string }) =>
      request<{ success: boolean }>('/api/dictionary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        },
        query: options?.targetLang ? { targetLang: options.targetLang } : {},
        body: JSON.stringify(item),
      }),
    remove: async (word: string, language: string, targetLang?: string) =>
      request<{ success: boolean }>(`/api/dictionary/${encodeURIComponent(word)}`, { method: 'DELETE', query: targetLang ? { language, targetLang } : { language } }),

    getReviewQueue: async (opts: { lang: string, mode: 'srs' | 'random' | 'deep_dive' | 'cram' | 'match', deckId?: (number | 'none' | 'all')[] | number | 'none' | 'all', difficulty?: string }) => {
      const queryParams = new URLSearchParams()
      queryParams.set('lang', opts.lang)
      queryParams.set('mode', opts.mode)

      if (opts.deckId !== undefined) {
        if (Array.isArray(opts.deckId)) {
          if (!opts.deckId.includes('all') && opts.deckId.length > 0)
            queryParams.set('deckId', opts.deckId.join(','))
        }
        else if (opts.deckId !== 'all') {
          queryParams.set('deckId', String(opts.deckId))
        }
      }

      if (opts.difficulty && opts.difficulty !== 'all')
        queryParams.set('difficulty', opts.difficulty)

      return request<UserDictItem[]>(`/api/dictionary/review?${queryParams.toString()}`)
    },

    submitReview: async (wordId: number, grade: number, options?: { idempotencyKey?: string, reviewedAt?: string }) =>
      request<{ success: boolean }>('/api/dictionary/review', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        },
        body: JSON.stringify({ wordId, grade, reviewedAt: options?.reviewedAt }),
      }),

    bulkDelete: async (wordIds: WordSelection) => request<{ success: boolean }>('/api/dictionary/bulk/delete', { method: 'POST', body: JSON.stringify(Array.isArray(wordIds) ? { wordIds } : { wordIds: [], selection: wordIds }) }),
    bulkMove: async (wordIds: WordSelection, deckIds: number[]) => request<{ success: boolean }>('/api/dictionary/bulk/move', { method: 'POST', body: JSON.stringify(Array.isArray(wordIds) ? { wordIds, deckIds } : { wordIds: [], selection: wordIds, deckIds }) }),

    generateExamples: async (word: string, language: string) =>
      request<GeneratedWordExamples>('/api/dictionary/generate-examples', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word, language }),
        withLlm: true,
      }),

    autoFillWord: async (word: string, language: string) =>
      request<WordAutoFillResponse>('/api/dictionary/auto-fill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word, language }),
        withLlm: true,
      }),

    generateDeepDive: async (word: string, language: string, mode: 'collocations' | 'radicals') =>
      request<unknown>('/api/dictionary/deep-dive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word, language, mode }),
        withLlm: true,
      }),

    checkPronunciation: async (word: string, language: string, audioBlob: Blob) => {
      const fd = new FormData()
      fd.append('audio', audioBlob, 'speech.webm')
      fd.append('word', word)
      fd.append('language', language)

      return request<{ score: number, heardText: string, heardPhonetic?: string, mistakeAnalysis?: string }>('/api/dictionary/pronunciation', {
        method: 'POST',
        body: fd,
        withLlm: true,
      })
    },

    importCsv: async (data: ImportCsvRequest) => request<{ success: boolean }>('/api/dictionary/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    catalog: async () => request<CatalogDeck[]>('/api/dictionary/catalog'),
    catalogWords: async (id: number) => request<CatalogWord[]>(`/api/dictionary/catalog/${id}/words`),
    cloneCatalog: async (id: number) => request<{ success: boolean, deckId: number }>(`/api/dictionary/catalog/${id}/clone`, { method: 'POST' }),
    promptsList: async () => request<PromptItem[]>('/api/dictionary/prompts'),
    promptsCreate: async (data: { name: string, prompt: string }) => request<PromptItem>('/api/dictionary/prompts', { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
    promptsUpdate: async (id: number, data: { name?: string, prompt?: string }) => request<PromptItem>(`/api/dictionary/prompts/${id}`, { method: 'PATCH', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }),
    promptsDelete: async (id: number) => request<{ success: boolean }>(`/api/dictionary/prompts/${id}`, { method: 'DELETE' }),
    chat: async (data: { word: string, language: string, customPromptId?: number, userPromptText?: string }) => request<{ response: string }>('/api/dictionary/chat', { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' }, withLlm: true }),
  },

  activity: {
    getStats: async () => request<{ heatmap: { date: string, count: number }[], learnedWords: number, readPages: number, difficulties: { language: string, difficulty: string, count: number }[], quizProgress?: { language: string, levelValue: string, bestScore: number, stars: number, unlocked: boolean }[] }>('/api/activity/stats'),
    getTokens: async (period?: string) => request<{
      stats: {
        action: string
        inputTokens: number
        outputTokens: number
        audioInputSeconds?: number
        audioOutputSeconds?: number
        cost: number | null
      }[]
      daily: {
        date: string
        inputTokens: number
        outputTokens: number
        audioInputSeconds?: number
        audioOutputSeconds?: number
        cost?: number | null
      }[]
      totalCost: number | null
    }>(`/api/activity/tokens${period ? `?period=${period}` : ''}`),
    sendHeartbeat: async (payload: { seconds: number, section: 'reader' | 'srs' | 'library' | 'other', occurredAt?: string }, options?: { keepalive?: boolean, idempotencyKey?: string }) => request<{ ok: boolean }>('/api/activity/heartbeat', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: {
        'Content-Type': 'application/json',
        ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      },
      silentErrors: true,
      keepalive: options?.keepalive,
    }),
    sendEvents: async (events: Array<{
      event: string
      meta?: Record<string, string | number | boolean | null> | null
      timestamp: string
    }>, options?: { keepalive?: boolean }) => request<{ accepted: number }>('/api/activity/events', {
      method: 'POST',
      body: JSON.stringify({ events }),
      headers: { 'Content-Type': 'application/json' },
      silentErrors: true,
      keepalive: options?.keepalive,
    }),
  },

  quiz: {
    getLevels: async (language: string) => request<{ id: number, language: string, levelValue: string, bestScore: number, stars: number, unlocked: boolean }[]>(`/api/quiz/levels?language=${language}`),
    generate: async (language: string, levelValue: string) => request<{ questions: { type: 'choice' | 'cloze' | 'reorder', question: string, options: string[], correctAnswer: string, explanation: string }[], cached: boolean }>('/api/quiz/generate', { method: 'POST', body: JSON.stringify({ language, levelValue }), headers: { 'Content-Type': 'application/json' }, withLlm: true }),
    submit: async (language: string, levelValue: string, score: number) => request<{ success: boolean, score: number, starsEarned: number, isPassed: boolean, nextLevelUnlocked: boolean, nextLevelValue: string | null }>('/api/quiz/submit', { method: 'POST', body: JSON.stringify({ language, levelValue, score }), headers: { 'Content-Type': 'application/json' } }),
  },

  llm: {
    getWordAnalysisVote: (target: WordAnalysisFeedbackTarget, signal?: AbortSignal) =>
      request<unknown>('/api/llm/word-analysis/feedback', { query: target, signal, silentErrors: true }),
    setWordAnalysisVote: (target: WordAnalysisFeedbackTarget, vote: WordAnalysisVote | null) =>
      request<unknown>('/api/llm/word-analysis/feedback', {
        method: 'PUT',
        body: JSON.stringify({ ...target, vote }),
        headers: { 'Content-Type': 'application/json' },
        silentErrors: true,
        retry: 0,
      }),
    setWordAnalysisReason: (target: WordAnalysisFeedbackTarget, reason: WordAnalysisFeedbackReason | null) =>
      request<unknown>('/api/llm/word-analysis/feedback', {
        method: 'PATCH',
        body: JSON.stringify({ ...target, reason }),
        headers: { 'Content-Type': 'application/json' },
        silentErrors: true,
        retry: 0,
      }),
    regenerateWordAnalysis: (word: string, language: string, targetLanguage: string) =>
      request<LlmAnalysis>('/api/llm/word-analysis/regenerate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word, language, targetLanguage }),
        timeout: 125_000,
        silentErrors: true,
      }),
    generate: async <T = unknown>(payload: {
      action?: string
      prompt?: string
      systemPrompt?: string
      messages?: Array<{ role: 'system' | 'user' | 'assistant', content: string }>
      json?: boolean
      temperature?: number
    }, options?: ApiRequestOptions) => request<{ success: boolean, data?: T, text?: string, usage?: unknown }>('/api/llm/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      withLlm: true,
      signal: options?.signal,
    }),
  },

  highlights: {
    list: async (bookId?: number) => {
      const queryStr = bookId ? `?bookId=${bookId}` : ''

      return request<Highlight[]>(`/api/highlights${queryStr}`)
    },
    create: async (data: {
      bookId: number
      text: string
      translation?: string | null
      note?: string | null
      color?: string
      chapter?: string | null
      mangaAnchor?: string | null
      pageNum: number
      analysisData?: LlmAnalysis | null
    }, options?: { idempotencyKey?: string }) =>
      request<Highlight>('/api/highlights', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        },
        body: JSON.stringify(data),
      }),
    update: async (id: number, data: {
      translation?: string | null
      note?: string | null
      color?: string
      chapter?: string | null
      pageNum?: number
      analysisData?: LlmAnalysis | null
    }) =>
      request<Highlight>(`/api/highlights/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    delete: async (id: number) =>
      request<{ success: boolean }>(`/api/highlights/${id}`, { method: 'DELETE' }),
  },

  plugins: {
    getMyPlugins: async () => request<UserPluginRecord[]>('/api/plugins/my', { silentErrors: true }),
    installPlugin: async (data: { pluginId: string, manifestUrl: string, settings?: string | null, isEnabled?: boolean }) =>
      request<UserPluginRecord>('/api/plugins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    updatePlugin: async (pluginId: string, data: { isEnabled?: boolean, settings?: string | null }) =>
      request<UserPluginRecord>(`/api/plugins/${pluginId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    uninstallPlugin: async (pluginId: string) =>
      request<{ success: boolean }>(`/api/plugins/${pluginId}`, { method: 'DELETE' }),
  },

  catalogPlugins: {
    getApproved: async () => request<CatalogPluginRecord[]>('/api/catalog/plugins'),
    getMy: async () => request<CatalogPluginRecord[]>('/api/catalog/plugins/my'),
    upload: async (file: File, pluginId?: string, onUploadProgress?: (progress: UploadProgress) => void) => {
      const fd = new FormData()
      fd.append('file', file)

      if (pluginId)
        fd.append('pluginId', pluginId)

      return request<CatalogPluginRecord>('/api/catalog/plugins/upload', {
        method: 'POST',
        body: fd,
        timeout: PLUGIN_UPLOAD_TIMEOUT_MS,
        onUploadProgress,
      })
    },
    delete: async (id: string) =>
      request<{ success: boolean }>(`/api/catalog/plugins/${id}`, { method: 'DELETE' }),
    deleteVersion: async (id: string, version: string) =>
      request<{ success: boolean }>(`/api/catalog/plugins/${id}/versions/${version}`, { method: 'DELETE' }),
  },

  subscriptions: {
    /** Локализованный список тарифов подписки (язык — в пути). */
    getTiers: async (lang: string) =>
      request<SubscriptionTier[]>(`/api/subscription-tiers/${lang}`, { silentErrors: true }),
  },

  push: {
    subscribe: async (sub: PushSubscription) =>
      request<void>('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub),
      }),
    unsubscribe: async (endpoint: string) =>
      request<void>('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }),
    getVapidPublicKey: async () =>
      request<unknown>('/api/push/vapid-public-key'),
    updateSettings: async (settings: { targetDeckId: number | 'all', timeStart: string, timeEnd: string, timezone: string, uiLanguage: string, pushCount: number }) =>
      request<void>('/api/push/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      }),
  },
}
