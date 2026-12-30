import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptAuthSession, clearAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { registerAuthContext, resetAuthContext } from '~/01.shared/lib/auth-context'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { UserDictItemSchema } from '~/01.shared/types/schemas/dictionary.schema'
import 'fake-indexeddb/auto'

const dictionary = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  page: vi.fn(),
  decks: vi.fn(),
  getReviewQueue: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
  bulkDelete: vi.fn(),
  bulkMove: vi.fn(),
  deleteDeck: vi.fn(),
}))
vi.mock('~/00.infrastructure/http/api.service', () => ({ api: { dictionary } }))

const { offlineDb } = await import('~/00.infrastructure/database/offline-db')
const { offlineService } = await import('~/00.infrastructure/database/offline.service')
const { outboxService } = await import('~/00.infrastructure/outbox/outbox.service')
const { DefaultDictionaryRepository } = await import('./dictionary.repository')

const card = UserDictItemSchema.parse({
  id: 1,
  word: 'Polish',
  language: 'en',
  translation: 'польский',
  notes: 'private',
  createdAt: '2026-03-01',
  updatedAt: '2026-03-02',
  due: '2026-04-01',
  reps: 12,
  deckIds: [9],
})
const other = { ...card, id: 2, word: 'polish', translation: 'полировать' }
const first = { limit: 1, offset: 0 }
const second = { limit: 1, offset: 1, beforeId: card.id, beforeUpdatedAt: card.updatedAt }

function page(item: typeof card, nextOffset: number | null) {
  return {
    items: [item],
    total: 2,
    totalWords: 2,
    nextOffset,
    languages: ['en'],
    deckCounts: [{ deckId: 9, count: 2 }],
  }
}

function connected(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: online })
}

async function login(id: number) {
  clearAuthSession({ broadcast: false })
  setAuthQueryScope(null)
  await acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', String(id))
  registerAuthContext(() => ({ userId: id, isSingleMode: false }))
  setAuthQueryScope(String(id))
}

beforeEach(async () => {
  await Promise.all(offlineDb.tables.map(table => table.clear()))
  vi.resetAllMocks()
  localStorage.clear()
  connected(true)
  await login(1)
  dictionary.upsert.mockResolvedValue({ success: true })
  dictionary.remove.mockResolvedValue({ success: true })
})

afterEach(() => {
  outboxService.resetRuntimeState()
  resetAuthContext()
  clearAuthSession({ broadcast: false })
  setAuthQueryScope(null)
  connected(true)
  localStorage.clear()
})

describe('dictionary session isolation', () => {
  it.each(['account', 'revision', 'language'])('rejects a late list body after a change of %s', async (change) => {
    const body = Promise.withResolvers<typeof card[]>()
    dictionary.list.mockReturnValueOnce(body.promise)
    const repo = new DefaultDictionaryRepository()
    const pending = repo.list()

    if (change === 'language')
      localStorage.setItem('global-app-language', 'zh')
    else
      await login(change === 'account' ? 2 : 1)

    body.resolve([card])
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(await offlineDb.dictionarySnapshots.count()).toBe(0)
    dictionary.page.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(repo.page(first)).rejects.toThrow('Failed to fetch')
  })

  it('does not fallback to the next user’s data after a network failure', async () => {
    const response = Promise.withResolvers<typeof card[]>()
    dictionary.list.mockReturnValueOnce(response.promise)
    const pending = new DefaultDictionaryRepository().list()
    await login(2)
    await offlineService.saveDictionary([other])
    response.reject(new TypeError('Failed to fetch'))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not cache an aborted page or replay a write from a previous login', async () => {
    const repo = new DefaultDictionaryRepository()
    const controller = new AbortController()
    const response = Promise.withResolvers<ReturnType<typeof page>>()
    dictionary.page.mockReturnValueOnce(response.promise)
    const pending = repo.page(first, { signal: controller.signal })
    controller.abort()
    response.resolve(page(card, 1))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(await offlineDb.dictionaryPages.count()).toBe(0)

    const started = Promise.withResolvers<void>()
    const late = Promise.withResolvers<void>()
    dictionary.upsert.mockImplementationOnce(() => {
      started.resolve()

      return late.promise
    })
    const write = repo.upsert(card)
    await started.promise
    await login(1)
    late.reject(new TypeError('Failed to fetch'))
    await expect(write).rejects.toBeDefined()
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })
})

describe('ordered dictionary writes', () => {
  it('keeps distinct spellings even for old queue keys and coalesces by exact spelling on remove', async () => {
    const repo = new DefaultDictionaryRepository()
    connected(false)
    await repo.upsert(card)
    await offlineDb.outboxMutations.toCollection().modify({ dedupeKey: 'dictionary.upsert:ru:en:polish' })
    await repo.upsert(other)
    expect(await offlineDb.outboxMutations.count()).toBe(2)
    await repo.remove('Polish', 'en')
    connected(true)
    await outboxService.flush()
    expect(dictionary.upsert).toHaveBeenCalledExactlyOnceWith(other, expect.objectContaining({ targetLang: 'ru' }))
    expect(dictionary.remove).toHaveBeenCalledExactlyOnceWith('Polish', 'en', 'ru')
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })

  it.each(['edit', 'delete'])('keeps a later %s after reconnecting during retry backoff', async (action) => {
    const repo = new DefaultDictionaryRepository()
    connected(false)
    await repo.upsert({ word: 'tea', language: 'en', translation: 'old', notes: 'keep' })
    connected(true)
    dictionary.upsert.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503, retryAfter: '60' }))
    expect((await outboxService.flush()).remaining).toBe(1)

    if (action === 'edit')
      await repo.upsert({ word: 'tea', language: 'en', translation: 'new' })
    else
      await repo.remove('tea', 'en')

    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
    await outboxService.flush()
    expect(await offlineDb.outboxMutations.count()).toBe(0)

    if (action === 'edit') {
      expect(dictionary.upsert).toHaveBeenCalledTimes(2)
      expect(dictionary.upsert.mock.calls[1][0]).toMatchObject({ translation: 'new', notes: 'keep' })
      expect(dictionary.upsert.mock.calls[1][1].idempotencyKey).not.toBe(dictionary.upsert.mock.calls[0][1].idempotencyKey)
    }
    else {
      expect(dictionary.upsert).toHaveBeenCalledTimes(1)
      expect(dictionary.remove).toHaveBeenCalledExactlyOnceWith('tea', 'en', 'ru')
    }
  })

  it('does not let an upsert pass a deletion that is already being sent', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionary([card, other])
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<void>()
    dictionary.remove.mockImplementationOnce(() => {
      started.resolve()

      return response.promise
    })
    await outboxService.enqueueDictionaryRemove(card.word, card.language)
    const flush = outboxService.flush()
    await started.promise
    await repo.upsert(card)
    const sentTooSoon = dictionary.upsert.mock.calls.length
    connected(false)
    response.resolve()
    await flush
    dictionary.list.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await repo.list()).toEqual([card, other])
    connected(true)
    await outboxService.flush()
    expect(sentTooSoon).toBe(0)
    expect(dictionary.upsert).toHaveBeenCalledExactlyOnceWith(card, expect.objectContaining({ targetLang: 'ru' }))
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })
})

describe('pending dictionary projections', () => {
  it('preserves adjacent pages and other languages after editing offline and reopening', async () => {
    const repo = new DefaultDictionaryRepository()
    dictionary.page.mockResolvedValueOnce(page(card, 1)).mockResolvedValueOnce(page(other, null))
    dictionary.get.mockResolvedValueOnce(card)
    dictionary.list.mockResolvedValueOnce([card, other])
    await repo.page(first)
    await repo.page(second)
    await repo.get(card.word, card.language)
    await repo.list()
    localStorage.setItem('global-app-language', 'zh')
    await offlineService.saveDictionary([{ ...card, targetLanguage: 'zh' }])
    localStorage.setItem('global-app-language', 'ru')
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', translation: 'edited', notes: null })
    outboxService.resetRuntimeState()

    const reopened = new DefaultDictionaryRepository()
    const lost = new TypeError('Failed to fetch')
    dictionary.page.mockRejectedValue(lost)
    dictionary.get.mockRejectedValue(lost)
    dictionary.list.mockRejectedValue(lost)
    const edited = { ...card, translation: 'edited', notes: null }
    expect(await reopened.page(second)).toEqual(page(other, null))
    expect(await reopened.page(first)).toEqual(page(edited, 1))
    expect(await reopened.get(card.word, card.language)).toEqual(edited)
    expect(await reopened.list()).toEqual([edited, other])

    localStorage.setItem('global-app-language', 'zh')
    expect(await reopened.list()).toEqual([{ ...card, targetLanguage: 'zh' }])
    localStorage.setItem('global-app-language', 'ru')
    await reopened.remove(card.word, card.language)
    expect(await reopened.list()).toEqual([other])
    expect(await reopened.page(first)).toMatchObject({ items: [], total: 1, totalWords: 1, nextOffset: 1 })
    await expect(reopened.get(card.word, card.language)).rejects.toMatchObject({ status: 404 })
    expect((await reopened.page(second)).items).toEqual([other])
  })

  it('overlays unsent edits and removals on stale server responses without leaking them into other accounts', async () => {
    const repo = new DefaultDictionaryRepository()
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', notes: 'new' })
    await repo.remove(other.word, other.language)
    connected(true)
    dictionary.list.mockResolvedValue([card, other])
    dictionary.get.mockResolvedValue(card)
    dictionary.page.mockResolvedValue(page(card, 1))
    dictionary.getReviewQueue.mockResolvedValue([card, other])
    const edited = { ...card, notes: 'new' }
    expect(await repo.list()).toEqual([edited])
    expect(await repo.get(card.word, 'en')).toEqual(edited)
    expect((await repo.page(first)).items).toEqual([edited])
    expect(await repo.getReviewQueue({ lang: 'en', mode: 'srs' })).toEqual([edited])
    await login(2)
    expect(await repo.list()).toEqual([card, other])
  })

  it('opens an edited card from a cached page without a prior link lookup or a legacy snapshot', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionaryPage(first, page(card, 1))
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', notes: 'new' })
    dictionary.get.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await repo.get(card.word, 'en')).toEqual({ ...card, notes: 'new' })
    await offlineService.saveDictionaryPage(second, page({ ...card, id: 3, language: 'de' }, null))
    await expect(repo.get(card.word)).rejects.toThrow('Failed to fetch')
  })

  it('keeps unsynced edits visible when another card is saved directly online', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionary([card, other])
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', notes: 'new' })
    connected(true)
    await repo.remove(other.word, other.language)
    connected(false)
    dictionary.list.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await repo.list()).toEqual([{ ...card, notes: 'new' }])
    expect(await offlineDb.outboxMutations.count()).toBe(1)
  })

  it('retains the page cursor and neighboring cache after replay of a deletion', async () => {
    const repo = new DefaultDictionaryRepository()
    dictionary.page.mockResolvedValueOnce(page(card, 1)).mockResolvedValueOnce(page(other, null))
    await repo.page(first)
    await repo.page(second)
    connected(false)
    await repo.remove(card.word, card.language)
    dictionary.page.mockRejectedValue(new TypeError('Failed to fetch'))
    const cursor = { id: card.id, updatedAt: card.updatedAt }
    expect(await repo.page(first)).toMatchObject({ items: [], nextCursor: cursor })
    connected(true)
    await outboxService.flush()
    connected(false)
    expect(await repo.page(first)).toMatchObject({ items: [], nextCursor: cursor })
    expect((await repo.page(second)).items).toEqual([other])
  })

  it('retains the acknowledged edit when another offline edit is still pending', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionary([card, other])
    await offlineService.saveDictionaryWord(card)
    await offlineService.saveDictionaryPage(first, page(card, 1))
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', translation: 'new' })
    await repo.upsert({ word: other.word, language: 'en', notes: 'modified' })
    connected(true)
    dictionary.upsert.mockResolvedValueOnce({ success: true }).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect((await outboxService.flush()).remaining).toBe(1)
    connected(false)
    const lost = new TypeError('Failed to fetch')
    dictionary.page.mockRejectedValue(lost)
    dictionary.get.mockRejectedValue(lost)
    dictionary.list.mockRejectedValue(lost)
    const changed = { ...card, translation: 'new' }
    expect(await repo.list()).toEqual([changed, { ...other, notes: 'modified' }])
    expect(await repo.get(card.word, card.language)).toEqual(changed)
    expect((await repo.page(first)).items).toEqual([changed])
  })
})

describe('dictionary reads and bulk writes during sync', () => {
  it.each(['bulkDelete', 'bulkMove', 'deleteDeck'] as const)('does not let %s overtake a pending edit', async (action) => {
    const repo = new DefaultDictionaryRepository()
    const change = () => {
      if (action === 'bulkDelete')
        return repo.bulkDelete([card.id])

      return action === 'bulkMove' ? repo.bulkMove([card.id], [11]) : repo.deleteDeck(9, 'delete_all')
    }

    connected(false)
    await repo.upsert(card)
    connected(true)
    dictionary.upsert.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503, retryAfter: '60' }))
    expect((await outboxService.flush()).remaining).toBe(1)
    await expect(change()).rejects.toMatchObject({ code: 'DICTIONARY_SYNC_PENDING' })
    expect(dictionary[action]).not.toHaveBeenCalled()
    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
    dictionary[action].mockResolvedValueOnce({ success: true })
    await expect(change()).resolves.toEqual({ success: true })
    expect(dictionary.upsert).toHaveBeenCalledTimes(2)
    expect(dictionary.upsert.mock.invocationCallOrder[1]).toBeLessThan(dictionary[action].mock.invocationCallOrder[0])
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })

  it('orders a filtered deletion after an in-flight save and refuses to skip failed changes', async () => {
    const repo = new DefaultDictionaryRepository()
    const started = Promise.withResolvers<void>()
    const response = Promise.withResolvers<void>()
    dictionary.upsert.mockImplementationOnce(() => {
      started.resolve()

      return response.promise
    })
    const edit = repo.upsert(card)
    await started.promise
    const deletion = repo.bulkDelete({
      filter: {
        targetLang: 'ru',
        language: 'en',
        search: '',
        decks: 'all',
        statuses: 'all',
        difficulties: 'all',
      },
      excludedIds: [],
    })
    dictionary.upsert.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409 }))
    response.reject(new TypeError('Failed to fetch'))
    await edit
    await expect(deletion).rejects.toMatchObject({ code: 'DICTIONARY_SYNC_PENDING' })
    expect(dictionary.bulkDelete).not.toHaveBeenCalled()
    expect(await offlineDb.outboxMutations.count()).toBe(1)
  })

  it.each(['list', 'get', 'page'] as const)('rejects stale %s data after a replay even for a reopened repository', async (method) => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionary([card, other])
    await offlineService.saveDictionaryWord(card)
    await offlineService.saveDictionaryPage(first, page(card, 1))
    connected(false)
    await repo.upsert({ word: card.word, language: 'en', translation: 'new' })
    connected(true)
    const body = Promise.withResolvers<unknown>()
    dictionary[method].mockReturnValueOnce(body.promise)
    const read = async (target: typeof repo) => {
      if (method === 'list')
        return (await target.list())[0]

      return method === 'page' ? (await target.page(first)).items[0] : target.get(card.word, 'en')
    }
    const late = read(repo)
    expect((await outboxService.flush()).synced).toBe(1)
    body.resolve(method === 'list' ? [card, other] : method === 'page' ? page(card, 1) : card)
    await expect(late).resolves.toMatchObject({ translation: 'new' })
    connected(false)
    dictionary[method].mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(read(new DefaultDictionaryRepository())).resolves.toMatchObject({ translation: 'new' })
  })

  it('prevents a late get from repopulating a deleted word after an online write', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionaryWord(card)
    const body = Promise.withResolvers<typeof card>()
    dictionary.get.mockReturnValueOnce(body.promise)
    const pending = repo.get(card.word, 'en')
    await repo.remove(card.word, 'en')
    body.resolve(card)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(await offlineService.getDictionaryWord(card.word, 'en')).toBeNull()
  })

  it('does not reintroduce a deleted card after a 404 acknowledgement and a delayed review query', async () => {
    const repo = new DefaultDictionaryRepository()
    await offlineService.saveDictionary([card, other])
    connected(false)
    await repo.remove(card.word, 'en')
    connected(true)
    const body = Promise.withResolvers<typeof card[]>()
    dictionary.getReviewQueue.mockReturnValueOnce(body.promise)
    const late = repo.getReviewQueue({ lang: 'en', mode: 'srs' })
    dictionary.remove.mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404 }))
    await outboxService.flush()
    body.resolve([card])
    await expect(late).rejects.toMatchObject({ name: 'AbortError' })
    expect(await offlineService.getDictionary()).toEqual([other])
  })
})
