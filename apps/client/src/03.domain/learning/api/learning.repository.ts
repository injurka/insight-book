import type { LearningRecord } from '@injurka/insight-book-contracts'
import type { ILearningRepository } from '../contract'
import type { IBookRepository } from '~/03.domain/book/contract'
import { LearningFeedSchema, LearningRecordSchema, ReadingProfileSchema } from '@injurka/insight-book-contracts'
import { z } from 'zod'
import { offlineDb } from '~/00.infrastructure/database/offline-db'
import { getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { request } from '~/00.infrastructure/http/api-client'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { learningScope } from './learning-scope'

async function cached<T>(
  key: string,
  schema: z.ZodType<T>,
  fetch: () => Promise<unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const scope = getCacheScope()
  const identity = learningScope()

  if (!identity || !scope)
    throw new Error('No active user')

  const table = offlineDb.learningCache
  const cacheKey = `${identity}:${key}`

  function checkScope() {
    signal?.throwIfAborted()

    if (identity !== learningScope())
      throw new Error('Learning account changed')
  }

  if (!isEffectivelyOffline()) {
    try {
      const data = schema.parse(await fetch())
      checkScope()
      await offlineDb.transaction('rw', table, async () => {
        await table.put({ scope, key: cacheKey, updatedAt: Date.now(), data })
        // Keep only a handful of recent books/languages for offline practice.
        await table.where('[scope+updatedAt]').between([scope, 0], [scope, Infinity]).reverse().offset(8).delete()
      }).catch(() => {})
      checkScope()

      return data
    }
    catch (error) {
      checkScope()

      if (!canUseOfflineFallback(error))
        throw error
    }
  }

  const row = await table.get([scope, cacheKey])
  checkScope()

  return schema.parse(row?.data)
}

export function createLearningRepository(bookRepository: Pick<IBookRepository, 'list' | 'getInfo' | 'getLocalImage'>): ILearningRepository {
  return {
    async books() {
      return isEffectivelyOffline() ? (await offlineService.getBooksList() ?? []) : bookRepository.list()
    },
    async book(id: number, signal?: AbortSignal) {
      if (!isEffectivelyOffline())
        return bookRepository.getInfo(id, { signal })

      const book = await offlineService.getBookInfo(id) ?? (await offlineService.getBooksList())?.find(item => item.id === id)

      return book ? { ...book, toc: await offlineService.getToc(id) ?? book.toc } : null
    },
    async canRead(book: { id: number, type?: string }, page: number) {
      if (!await offlineService.getPage(book.id, page))
        return false

      return book.type !== 'manga' || Boolean(await bookRepository.getLocalImage(book.id, page))
    },
    feed(language: string, signal?: AbortSignal) {
      return cached(
        `feed:${language}`,
        LearningFeedSchema,
        () =>
          request('/api/learning/feed', { query: { language }, signal, silentErrors: true }),
        signal,
      )
    },
    vocabulary(id: number, signal?: AbortSignal) {
      return cached(
        `profile:${id}`,
        ReadingProfileSchema,
        () =>
          request(`/api/learning/books/${id}`, { signal, timeout: 125000, silentErrors: true }),
        signal,
      )
    },
    async load(plugin: string, signal?: AbortSignal) {
      return LearningRecordSchema.parse(await request(`/api/learning/state/${plugin}`, { signal, silentErrors: true }))
    },
    async save(plugin: string, body: LearningRecord, signal?: AbortSignal) {
      return LearningRecordSchema.extend({ saved: z.boolean() }).parse(await request(`/api/learning/state/${plugin}`, {
        method: 'PUT',
        body,
        signal,
        silentErrors: true,
      }))
    },
  }
}
