import type { InsightBookPluginApiFacade, PluginHttpRequestOptions, PluginLlmGeneratePayload, PluginLlmGenerateResult } from '@injurka/insight-book-plugin-api'
import { assertReviewGrade } from '@injurka/insight-book-plugin-api'
import { api, BASE_API_URL, request } from '~/00.infrastructure/http/api.service'
import { currentAccountId } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'

function executePluginRequest<T = unknown>(endpoint: string, options?: PluginHttpRequestOptions): Promise<T> {
  const opts = options || {}

  return request<T>(endpoint, {
    method: (opts.method || 'GET') as ('GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS' | 'CONNECT' | 'TRACE'),
    body: opts.body as BodyInit | Record<string, unknown> | null | undefined,
    headers: opts.headers,
    query: opts.query ?? opts.params,
    withLlm: opts.withLlm,
    silentErrors: opts.silentErrors,
    signal: opts.signal,
  })
}

export function createApiFacade(): InsightBookPluginApiFacade {
  return {
    request: executePluginRequest,
    llm: {
      generate: <T = unknown>(payload: PluginLlmGeneratePayload, options?: Pick<PluginHttpRequestOptions, 'signal'>): Promise<PluginLlmGenerateResult<T>> => {
        return api.llm.generate<T>(payload, options)
      },
    },
    dictionary: {
      getCharacterCandidates: (language, characters) => useRepos().dictionary.candidates(language, characters),
      getWords: async () => {
        try {
          return await useRepos().dictionary.list()
        }
        catch {
          return []
        }
      },
      getDueWords: async (language: string) => {
        return useRepos().dictionary.getReviewQueue({
          lang: language,
          mode: 'srs',
          deckId: 'all',
          difficulty: 'all',
        })
      },
      updateWordStats: async (id: number, score: number) => {
        assertReviewGrade(score)
        await useRepos().dictionary.submitReview(id, score)
      },
      submitGrade: async (wordId: number, grade: number) => {
        assertReviewGrade(grade)
        await useRepos().dictionary.submitReview(wordId, grade)
      },
    },
    reader: {
      getCurrentBook: async () => {
        try {
          const { useBookStore } = await import('~/03.domain/book')

          return useBookStore().currentBookInfo
        }
        catch {
          return null
        }
      },
    },
    user: {
      getStorageScope: () => {
        const account = currentAccountId()

        if (!account)
          return null

        const url = new URL(BASE_API_URL || '/', window.location.origin)

        return JSON.stringify([url.origin, url.pathname.replace(/\/+$/, ''), account])
      },
      getProfile: async () => {
        try {
          const { useAuthStore } = await import('~/03.domain/session')

          return useAuthStore().user
        }
        catch {
          return null
        }
      },
    },
    client: api as unknown as Record<string, unknown>,
  }
}
