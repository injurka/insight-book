import type { InsightBookPluginApiFacade, PluginHttpRequestOptions, PluginLlmGeneratePayload, PluginLlmGenerateResult } from '@injurka/insight-book-plugin-api'
import { assertReviewGrade } from '@injurka/insight-book-plugin-api'
import { getActivePinia } from 'pinia'
import { api, request } from '~/00.infrastructure/http/api.service'
import { pluginStorageScope } from '~/03.domain/plugin/storage'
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
  const { dictionary } = useRepos()
  const pinia = getActivePinia()

  return {
    request: executePluginRequest,
    llm: {
      generate: <T = unknown>(payload: PluginLlmGeneratePayload, options?: Pick<PluginHttpRequestOptions, 'signal'>): Promise<PluginLlmGenerateResult<T>> => {
        return api.llm.generate<T>(payload, options)
      },
    },
    dictionary: {
      getCharacterCandidates: (language, characters) => dictionary.candidates(language, characters),
      getWords: async () => {
        try {
          return await dictionary.list()
        }
        catch {
          return []
        }
      },
      getDueWords: async (language: string) => {
        return dictionary.getReviewQueue({
          lang: language,
          mode: 'srs',
          deckId: 'all',
          difficulty: 'all',
        })
      },
      updateWordStats: async (id: number, score: number) => {
        assertReviewGrade(score)
        await dictionary.submitReview(id, score)
      },
      submitGrade: async (wordId: number, grade: number) => {
        assertReviewGrade(grade)
        await dictionary.submitReview(wordId, grade)
      },
    },
    reader: {
      getCurrentBook: async () => {
        try {
          const { useBookStore } = await import('~/03.domain/book')

          return useBookStore(pinia).currentBookInfo
        }
        catch {
          return null
        }
      },
    },
    user: {
      getStorageScope: pluginStorageScope,
      getProfile: async () => {
        try {
          const { useAuthStore } = await import('~/03.domain/session')

          return useAuthStore(pinia).user
        }
        catch {
          return null
        }
      },
    },
    client: api,
  }
}
