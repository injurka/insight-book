import type { APIRequestContext } from '@playwright/test'
import { getAdminToken, trackDictionaryWord } from '../fixtures'

export interface SeedWord {
  word: string
  translation: string
  language?: string
}

/**
 * Логин через API (Bearer token) и добавление слов в словарь admin'а
 * напрямую через POST /api/dictionary — быстрее и стабильнее, чем через UI.
 *
 * NB: baseURL у request-фикстуры — это vite dev-сервер, /api проксируется
 * на e2e backend, поэтому относительные пути работают.
 */
export async function seedDictionaryWords(request: APIRequestContext, words: SeedWord[]) {
  const token = await getAdminToken(request)

  const headers = { Authorization: `Bearer ${token}` }
  for (const w of words) {
    trackDictionaryWord(w.word, w.language)
    const res = await request.post('/api/dictionary', {
      headers,
      data: {
        word: w.word,
        translation: w.translation,
        language: w.language ?? 'en',
      },
    })
    if (!res.ok())
      throw new Error(`Failed to seed word "${w.word}": ${res.status()} ${await res.text()}`)
  }
}
