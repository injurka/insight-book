import type { Book, Highlight } from '~/01.shared/types/models'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptAuthSession, clearAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { registerAuthContext, resetAuthContext } from '~/01.shared/lib/auth-context'
import { registerForcedOfflineReader, resetForcedOfflineReader } from '~/01.shared/lib/network-state'
import 'fake-indexeddb/auto'

const apiMocks = vi.hoisted(() => ({
  activity: { sendHeartbeat: vi.fn() },
  books: {
    updateInfo: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
    getInfo: vi.fn(),
  },
  dictionary: {
    submitReview: vi.fn(),
    upsert: vi.fn(),
    remove: vi.fn(),
  },
  highlights: {
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('~/00.infrastructure/http/api.service', () => ({ api: apiMocks }))

const { offlineDb } = await import('~/00.infrastructure/database/offline-db')
const { offlineService } = await import('~/00.infrastructure/database/offline.service')
const {
  configureOutboxService,
  outboxService,
  failedByType,
  failedOutboxCount,
  conflictedChangesCount,
  legacyDictionaryCount,
} = await import('./outbox.service')

function setNavigatorOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: online,
  })
}

beforeEach(async () => {
  await Promise.all(offlineDb.tables.map(table => table.clear()))
  vi.clearAllMocks()
  resetForcedOfflineReader()
  setNavigatorOnline(true)
  localStorage.clear()
  clearAuthSession({ broadcast: false })
  acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', '1')
  outboxService.resetRuntimeState()
  configureOutboxService({ onSynced: undefined })
})

describe('outboxService', () => {
  it('sends an online answer after an older offline answer for the same card', async () => {
    setActivePinia(createPinia())
    const { DefaultDictionaryRepository } = await import('~/03.domain/dictionary/api/dictionary.repository')
    const repo = new DefaultDictionaryRepository()
    await outboxService.enqueueDictionaryReview(9, 1)
    await repo.submitReview(9, 3)
    expect(apiMocks.dictionary.submitReview).not.toHaveBeenCalled()
    apiMocks.dictionary.submitReview.mockResolvedValue({ success: true })
    await outboxService.flush()
    expect(apiMocks.dictionary.submitReview.mock.calls.map(call => call[1])).toEqual([1, 3])
  })

  it('keeps event identities and original grade time across the very first lost response', async () => {
    setActivePinia(createPinia())
    const { DefaultDictionaryRepository } = await import('~/03.domain/dictionary/api/dictionary.repository')
    const { DefaultHighlightsRepository } = await import('~/03.domain/highlight/api/highlights.repository')
    const lost = new TypeError('Failed to fetch')
    const data = { bookId: 1, pageNum: 3, text: 'Hello', color: 'yellow' }
    apiMocks.dictionary.submitReview.mockRejectedValueOnce(lost).mockResolvedValueOnce({ success: true })
    apiMocks.highlights.create.mockRejectedValueOnce(lost).mockResolvedValueOnce({ ...data, id: 8, userId: 1, createdAt: new Date().toISOString() })

    try {
      await new DefaultDictionaryRepository().submitReview(3, 2)
      await new DefaultHighlightsRepository().create(data)
      expect((await outboxService.flush()).synced).toBe(2)
      const calls = apiMocks.dictionary.submitReview.mock.calls
      expect(calls[0][2]).toEqual({ idempotencyKey: expect.any(String), reviewedAt: expect.any(String) })
      expect(calls[1][2]).toEqual(calls[0][2])
      const created = apiMocks.highlights.create.mock.calls
      expect(created[0][1].idempotencyKey).toBeTruthy()
      expect(created[0][1]).toEqual(created[1][1])
    }
    finally {
      setActivePinia(undefined)
    }
  })

  it('separates language pairs and asks before replaying a legacy mutation', async () => {
    await outboxService.enqueueDictionaryUpsert({ word: 'tea', language: 'en', translation: 'чай' }, 'ru')
    await outboxService.enqueueDictionaryUpsert({ word: 'tea', language: 'en', translation: '茶' }, 'zh')
    await outboxService.enqueueDictionaryRemove('tea', 'en', 'ru')
    await outboxService.flush()
    expect(apiMocks.dictionary.upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ translation: '茶' }), expect.objectContaining({ targetLang: 'zh' }))
    expect(apiMocks.dictionary.remove).toHaveBeenCalledWith('tea', 'en', 'ru')
    await outboxService.enqueueDictionaryRemove('coffee', 'en', 'ru')
    await offlineDb.outboxMutations.toCollection().modify({ payload: { word: 'coffee', language: 'en' } })
    await outboxService.flush()
    expect(legacyDictionaryCount.value).toBe(1)
    await outboxService.retryFailed()
    expect(apiMocks.dictionary.remove).toHaveBeenCalledTimes(1)
    await outboxService.retryFailed('zh')
    expect(apiMocks.dictionary.remove).toHaveBeenLastCalledWith('coffee', 'en', 'zh')
  })

  it.each([404, 409])('keeps unavailable reviews for confirmation on %i', async (status) => {
    await outboxService.enqueueDictionaryReview(41, 1)
    apiMocks.dictionary.submitReview.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status }))
    await outboxService.flush()
    expect(conflictedChangesCount.value).toBe(1)
    expect(await outboxService.hasQueuedReview(41)).toBe(true)
    await outboxService.retryFailed(undefined, true)
    expect(await outboxService.hasQueuedReview(41)).toBe(false)
    expect(apiMocks.dictionary.submitReview).toHaveBeenCalledTimes(1)
  })

  it('surfaces exhausted retries after restart and never lets a later grade jump ahead', async () => {
    await outboxService.enqueueDictionaryReview(41, 1)
    await outboxService.enqueueDictionaryReview(41, 3)

    for (let i = 0; i < 5; i++) {
      apiMocks.dictionary.submitReview.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503 }))
      await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
      await outboxService.flush()
    }

    expect(apiMocks.dictionary.submitReview).toHaveBeenCalledTimes(5)
    outboxService.resetRuntimeState()
    await outboxService.refreshPendingCount()
    expect(failedOutboxCount.value).toBe(2)
    expect([...failedByType.value]).toEqual([['dictionary.submitReview', 2]])
    apiMocks.dictionary.submitReview.mockResolvedValue({ success: true })
    await outboxService.retryFailed()
    expect(apiMocks.dictionary.submitReview.mock.calls.slice(-2).map(args => args[1])).toEqual([1, 3])
    expect(failedOutboxCount.value).toBe(0)
    expect(failedByType.value.size).toBe(0)
  })

  it('hides failed activity intervals while surfacing user changes', async () => {
    await outboxService.enqueueHeartbeat({ seconds: 14, section: 'srs', occurredAt: new Date().toISOString() }, 'interval')
    await offlineDb.outboxMutations.toCollection().modify({ status: 'failed', conflictedChange: true })
    await outboxService.refreshPendingCount()
    expect(failedOutboxCount.value).toBe(0)
    expect(failedByType.value.size).toBe(0)
    expect(conflictedChangesCount.value).toBe(0)

    await outboxService.enqueueDictionaryReview(41, 1)
    await offlineDb.outboxMutations.toCollection().modify({ status: 'failed' })
    await outboxService.refreshPendingCount()
    expect(failedOutboxCount.value).toBe(1)
    expect([...failedByType.value]).toEqual([['dictionary.submitReview', 1]])
    expect(await offlineDb.outboxMutations.count()).toBe(2)
  })

  it('retains offline training intervals with their original date until acknowledged', async () => {
    const { activityRepository } = await import('~/03.domain/activity/api/activity.repository')
    setNavigatorOnline(false)
    await activityRepository.sendHeartbeat(14, 'srs')
    const [row] = await offlineDb.outboxMutations.toArray()
    expect(row.payload).toMatchObject({ seconds: 14, section: 'srs', occurredAt: expect.any(String) })
    expect(apiMocks.activity.sendHeartbeat).not.toHaveBeenCalled()
    setNavigatorOnline(true)
    await outboxService.flush()
    expect(apiMocks.activity.sendHeartbeat).toHaveBeenCalledWith(row.payload, { idempotencyKey: row.idempotencyKey })
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })

  it('keeps unsent progress visible across a restart and allows a manual retry', async () => {
    const book = { id: 52, currentPage: 1, title: 'Novel', createdAt: '2026-01-01' } as Book
    const { createBookRepository } = await import('~/03.domain/book/api')
    const repo = createBookRepository()
    await offlineService.saveBookInfo(52, book)
    await offlineService.saveBooksList([book])
    await repo.queueProgress(52, 37)

    for (let i = 0; i < 5; i++) {
      apiMocks.books.updateInfo.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503 }))
      await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
      await outboxService.flush()
    }

    outboxService.resetRuntimeState()
    apiMocks.books.getInfo.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(book)
    expect((await repo.getInfo(52))?.currentPage).toBe(37)
    expect((await repo.getInfo(52))?.currentPage).toBe(37)
    await outboxService.retryFailed()
    expect(apiMocks.books.updateInfo).toHaveBeenCalledTimes(6)
    expect(await offlineDb.outboxMutations.count()).toBe(0)
    expect((await offlineService.getBooksList())?.[0]?.currentPage).toBe(37)
  })

  it('respects Retry-After and protects deliberate backwards navigation from a late response', async () => {
    await offlineService.saveBookInfo(1, { id: 1, currentPage: 1 } as Book)
    await outboxService.enqueueBookProgress(1, { currentPage: 37 })
    const before = Date.now()
    apiMocks.books.updateInfo.mockRejectedValueOnce(Object.assign(new Error('limit'), { status: 429, retryAfter: '60' }))
    expect((await outboxService.flush()).remaining).toBe(1)
    expect((await offlineDb.outboxMutations.toArray())[0].nextRetryAt).toBeGreaterThanOrEqual(before + 60_000)
    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })
    apiMocks.books.updateInfo.mockImplementationOnce(() => outboxService.enqueueBookProgress(1, { currentPage: 12 }))
    await outboxService.flush()
    expect((await offlineService.getBookInfo(1))?.currentPage).toBe(12)
    await outboxService.flush()
  })

  it('removes the deleted book, pages and pending progress only from the original account', async () => {
    const { createBookRepository } = await import('~/03.domain/book/api')
    const repo = createBookRepository()
    const book = { id: 52, currentPage: 1, title: 'Novel', createdAt: '2026-01-01' } as Book
    await offlineService.saveBooksList([book])
    await offlineService.saveBookInfo(52, book)
    await offlineService.saveToc(52, [])
    await repo.queueProgress(52, 37)
    apiMocks.books.delete.mockImplementationOnce(async () => {
      localStorage.setItem('insight_uid', '2')
      await offlineService.saveBookInfo(52, book)

      return { success: true }
    })
    await repo.delete(52)
    expect(await offlineService.getBookInfo(52)).toEqual(book)
    localStorage.setItem('insight_uid', '1')
    expect(await offlineService.getBooksList()).toEqual([])
    expect(await offlineService.getBookInfo(52)).toBeNull()
    expect(await offlineDb.bookTocs.count()).toBe(0)
    expect(await outboxService.pendingBookPages()).toEqual(new Map())
  })

  it('ignores a stale shelf response after deletion and keeps a refused removal intact', async () => {
    const { createBookRepository } = await import('~/03.domain/book/api')
    const repo = createBookRepository()
    const books = [52, 53].map(id => ({ id, currentPage: 1, title: 'Novel', createdAt: '2026-01-01' } as Book))
    await offlineService.saveBooksList(books)
    await repo.queueProgress(52, 37)
    registerAuthContext(() => ({ userId: 1, isSingleMode: false }))

    try {
      apiMocks.books.delete.mockRejectedValueOnce(new Error('refused'))
      await expect(repo.delete(52)).rejects.toThrow('refused')
      expect(await offlineService.getBooksList()).toHaveLength(2)
      expect((await outboxService.pendingBookPages()).get(52)).toBe(37)
      apiMocks.books.delete.mockResolvedValueOnce({ success: true })
      apiMocks.books.list.mockImplementationOnce(async () => {
        await repo.delete(52)

        return books
      })
      expect((await repo.list()).map(book => book.id)).toEqual([53])
      apiMocks.books.list.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      expect((await createBookRepository().list()).map(book => book.id)).toEqual([53])
      await repo.flushProgress()
      expect(apiMocks.books.updateInfo).not.toHaveBeenCalled()
    }
    finally {
      resetAuthContext()
    }
  })

  it('retries a failed local purge after restart without sending the deleted progress', async () => {
    const { createBookRepository } = await import('~/03.domain/book/api')
    const repo = createBookRepository()
    await offlineService.saveBookInfo(52, { id: 52, currentPage: 1 } as Book)
    await repo.queueProgress(52, 37)
    const purge = vi.spyOn(offlineService, 'removeFromShelf').mockRejectedValueOnce(new Error('busy'))
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      apiMocks.books.delete.mockResolvedValueOnce({ success: true })
      await repo.delete(52)
      await repo.flushProgress()
      expect(apiMocks.books.updateInfo).not.toHaveBeenCalled()
      apiMocks.books.getInfo.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await expect(createBookRepository().getInfo(52)).rejects.toThrow('Failed to fetch')
      expect(purge).toHaveBeenCalledTimes(2)
      expect(await offlineService.getBookInfo(52)).toBeNull()
    }
    finally {
      log.mockRestore()
      purge.mockRestore()
    }
  })

  it('retains the latest position per book across a rapid switch', async () => {
    const book = { id: 1, currentPage: 1 } as Book
    await offlineService.saveBooksList([book])
    await offlineService.saveBookInfo(1, book)
    await outboxService.enqueueBookProgress(1, { currentPage: 33 })
    await outboxService.enqueueBookProgress(1, { currentPage: 34 })
    await outboxService.enqueueBookProgress(2, { currentPage: 7 })
    expect(await outboxService.pendingBookPages()).toEqual(new Map([[1, 34], [2, 7]]))
    await outboxService.flush()
    expect(apiMocks.books.updateInfo).toHaveBeenCalledWith(1, { currentPage: 34 })
    expect(apiMocks.books.updateInfo).toHaveBeenCalledWith(2, { currentPage: 7 })
    expect((await outboxService.pendingBookPages()).size).toBe(0)
    expect((await offlineService.getBookInfo(1))?.currentPage).toBe(34)
    expect((await offlineService.getBooksList())?.[0]?.currentPage).toBe(34)
  })

  it('coalesces repeated book progress updates into a single mutation with latest page', async () => {
    await outboxService.enqueueBookProgress(7, { currentPage: 2, lastReadPosition: 0.2 })
    await outboxService.enqueueBookProgress(7, { currentPage: 5 })
    await outboxService.enqueueBookProgress(7, { currentPage: 9, lastReadPosition: 0.9 })

    expect(outboxService.pendingCount.value).toBe(1)

    const onSynced = vi.fn()
    configureOutboxService({ onSynced })
    apiMocks.books.updateInfo.mockResolvedValue({ success: true })

    const result = await outboxService.flush()

    expect(result).toEqual({
      synced: 1,
      failed: 0,
      remaining: 0,
      touchedDomains: ['books'],
    })
    expect(apiMocks.books.updateInfo).toHaveBeenCalledExactlyOnceWith(7, {
      currentPage: 9,
      lastReadPosition: 0.9,
    })
    expect(onSynced).toHaveBeenCalledWith(result)
  })

  it('keeps book progress changed while the previous revision is being sent', async () => {
    await outboxService.enqueueBookProgress(7, { currentPage: 2, lastReadPosition: 0.2 })
    apiMocks.books.updateInfo
      .mockImplementationOnce(async () => {
        await outboxService.enqueueBookProgress(7, { currentPage: 5 })

        return { success: true }
      })
      .mockResolvedValueOnce({ success: true })

    expect((await outboxService.flush()).remaining).toBe(1)
    expect((await outboxService.flush()).remaining).toBe(0)
    expect(apiMocks.books.updateInfo).toHaveBeenNthCalledWith(2, 7, {
      currentPage: 5,
      lastReadPosition: 0.2,
    })
  })

  it('retries a transient failure without a new network or visibility event', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })

    try {
      await outboxService.enqueueBookProgress(7, { currentPage: 2 })
      apiMocks.books.updateInfo
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ success: true })

      expect((await outboxService.flush()).remaining).toBe(1)
      await vi.advanceTimersByTimeAsync(1999)
      expect(apiMocks.books.updateInfo).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await vi.waitFor(() => expect(outboxService.pendingCount.value).toBe(0))
      expect(apiMocks.books.updateInfo).toHaveBeenCalledTimes(2)
    }
    finally {
      outboxService.resetRuntimeState()
      vi.useRealTimers()
    }
  })

  it('replays SRS reviews in FIFO order and cancels conflicting dictionary upsert/remove', async () => {
    await outboxService.enqueueDictionaryReview(101, 3)
    await outboxService.enqueueDictionaryReview(102, 4)
    await outboxService.enqueueDictionaryUpsert({ word: 'gift', language: 'en', translation: 'подарок' })
    await outboxService.enqueueDictionaryRemove('gift', 'en')

    expect(outboxService.pendingCount.value).toBe(3)

    apiMocks.dictionary.submitReview.mockResolvedValue({ success: true })
    apiMocks.dictionary.remove.mockResolvedValue({ success: true })

    const result = await outboxService.flush()

    expect(result.synced).toBe(3)
    expect(result.remaining).toBe(0)
    expect(apiMocks.dictionary.upsert).not.toHaveBeenCalled()
    expect(apiMocks.dictionary.submitReview).toHaveBeenNthCalledWith(
      1,
      101,
      3,
      { idempotencyKey: expect.any(String), reviewedAt: expect.any(String) },
    )
    expect(apiMocks.dictionary.submitReview).toHaveBeenNthCalledWith(
      2,
      102,
      4,
      { idempotencyKey: expect.any(String), reviewedAt: expect.any(String) },
    )
    expect(apiMocks.dictionary.submitReview.mock.calls[0][2].idempotencyKey).not.toBe(apiMocks.dictionary.submitReview.mock.calls[1][2].idempotencyKey)
    expect(apiMocks.dictionary.remove).toHaveBeenCalledExactlyOnceWith('gift', 'en', 'ru')
  })

  it('merges highlight updates into pending temp create, drops cancelled temp highlights, and reconciles created ID', async () => {
    const tempHighlight: Highlight = {
      id: -10,
      userId: 1,
      bookId: 5,
      text: 'Quote',
      color: 'yellow',
      pageNum: 2,
      note: null,
      createdAt: '2026-01-01',
    }
    await offlineService.saveHighlights(5, [tempHighlight])

    // Highlight -10: created, then updated locally before sync
    await outboxService.enqueueHighlightCreate(-10, { bookId: 5, text: 'Quote', color: 'yellow', pageNum: 2 })
    await outboxService.enqueueHighlightUpdate(-10, { color: 'blue', note: 'Updated note' })

    // Highlight -20: created and deleted offline -> should never hit network
    await outboxService.enqueueHighlightCreate(-20, { bookId: 5, text: 'Temp', color: 'green', pageNum: 3 })
    await outboxService.enqueueHighlightDelete(-20)

    expect(outboxService.pendingCount.value).toBe(1)

    apiMocks.highlights.create.mockResolvedValue({
      id: 99,
      userId: 1,
      bookId: 5,
      text: 'Quote',
      color: 'blue',
      pageNum: 2,
      note: 'Updated note',
      createdAt: '2026-01-01',
    })

    const result = await outboxService.flush()

    expect(result.synced).toBe(1)
    expect(apiMocks.highlights.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      bookId: 5,
      text: 'Quote',
      color: 'blue',
      note: 'Updated note',
    }), { idempotencyKey: expect.any(String) })
    expect(apiMocks.highlights.delete).not.toHaveBeenCalled()

    const cachedHighlights = await offlineService.getHighlights(5)
    expect(cachedHighlights?.map(h => h.id)).toEqual([99])
  })

  it('does not turn a lost create response into a stale overwrite', async () => {
    const data = {
      bookId: 5,
      text: 'Quote',
      color: 'yellow',
      pageNum: 2,
      note: 'before',
    }
    await outboxService.enqueueHighlightCreate(
      -10,
      data,
      'retried-quote',
      true,
    )
    apiMocks.highlights.create.mockResolvedValueOnce({
      ...data,
      id: 99,
      userId: 1,
      color: 'blue',
      note: 'on another device',
      createdAt: '2026-01-01',
    })
    expect((await outboxService.flush()).remaining).toBe(0)
    expect(apiMocks.highlights.update).not.toHaveBeenCalled()
  })

  it('replays only the edits made after a lost response and preserves explicit null', async () => {
    const data = {
      bookId: 5,
      text: 'Quote',
      color: 'yellow',
      pageNum: 2,
      note: 'before',
    }
    await outboxService.enqueueHighlightCreate(
      -10,
      data,
      'retried-quote',
      true,
    )
    await outboxService.enqueueHighlightUpdate(-10, { note: null })
    apiMocks.highlights.create.mockResolvedValueOnce({
      ...data,
      id: 99,
      userId: 1,
      color: 'blue',
      createdAt: '2026-01-01',
    })
    await outboxService.flush()
    await outboxService.flush()
    expect(apiMocks.highlights.update).toHaveBeenCalledExactlyOnceWith(99, { note: null })
  })

  it('completes a cancelled create if a retry confirms it was already deleted', async () => {
    await outboxService.enqueueHighlightCreate(
      -10,
      { bookId: 5, text: 'Quote', color: 'yellow', pageNum: 2 },
      'retried-quote',
      true,
    )
    await outboxService.enqueueHighlightDelete(-10)
    apiMocks.highlights.create.mockRejectedValueOnce(Object.assign(new Error('Deleted'), { status: 409, code: 'HIGHLIGHT_DELETED' }))
    const result = await outboxService.flush()
    expect(result.failed).toBe(0)
    expect(await offlineDb.outboxMutations.count()).toBe(0)
  })

  it('sends an edit made during highlight creation with the server ID', async () => {
    await outboxService.enqueueHighlightCreate(-10, { bookId: 5, text: 'Quote', color: 'yellow', pageNum: 2 })
    apiMocks.highlights.create.mockImplementationOnce(async () => {
      await outboxService.enqueueHighlightUpdate(-10, { color: 'blue' })

      return {
        id: 99,
        userId: 1,
        bookId: 5,
        text: 'Quote',
        color: 'yellow',
        pageNum: 2,
        createdAt: '2026-01-01',
      }
    })
    apiMocks.highlights.update.mockResolvedValueOnce({ success: true })

    expect((await outboxService.flush()).remaining).toBe(1)
    expect((await outboxService.flush()).remaining).toBe(0)
    expect(apiMocks.highlights.create).toHaveBeenCalledTimes(1)
    expect(apiMocks.highlights.update).toHaveBeenCalledExactlyOnceWith(99, expect.objectContaining({ color: 'blue' }))
  })

  it('keeps a creation when two tabs receive the same successful response without Web Locks', async () => {
    vi.resetModules()
    const { outboxService: otherOutbox } = await import('./outbox.service')
    let releaseResponse!: () => void
    const bothRequestsWaiting = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    const response = {
      id: 99,
      userId: 1,
      bookId: 5,
      text: 'Quote',
      color: 'yellow',
      pageNum: 2,
      createdAt: '2026-01-01',
    }

    apiMocks.highlights.create.mockImplementation(async () => {
      if (apiMocks.highlights.create.mock.calls.length === 2)
        releaseResponse()

      await bothRequestsWaiting

      return response
    })
    apiMocks.highlights.delete.mockResolvedValue({ success: true })
    await outboxService.enqueueHighlightCreate(-10, { bookId: 5, text: 'Quote', color: 'yellow', pageNum: 2 })

    try {
      await Promise.all([outboxService.flush(), otherOutbox.flush()])
      await outboxService.flush()

      expect(apiMocks.highlights.create).toHaveBeenCalledTimes(2)
      expect(apiMocks.highlights.create.mock.calls[0][1]).toEqual(apiMocks.highlights.create.mock.calls[1][1])
      expect(apiMocks.highlights.delete).not.toHaveBeenCalled()
    }
    finally {
      otherOutbox.resetRuntimeState()
    }
  })

  it('deletes only when a started creation was actually cancelled', async () => {
    await outboxService.enqueueHighlightCreate(-10, { bookId: 5, text: 'Quote', color: 'yellow', pageNum: 2 })
    apiMocks.highlights.create.mockImplementationOnce(async () => {
      await outboxService.enqueueHighlightDelete(-10)

      return {
        id: 99,
        userId: 1,
        bookId: 5,
        text: 'Quote',
        color: 'yellow',
        pageNum: 2,
        createdAt: '2026-01-01',
      }
    })
    apiMocks.highlights.delete.mockResolvedValueOnce({ success: true })

    expect((await outboxService.flush()).remaining).toBe(1)
    expect((await outboxService.flush()).remaining).toBe(0)
    expect(apiMocks.highlights.delete).toHaveBeenCalledExactlyOnceWith(99)
  })

  it('isolates outbox mutations by user scope and respects forced offline mode', async () => {
    await outboxService.enqueueBookProgress(1, { currentPage: 3 })

    localStorage.setItem('insight_uid', '2')
    expect(await outboxService.refreshPendingCount()).toBe(0)
    await outboxService.enqueueBookProgress(2, { currentPage: 8 })
    expect(outboxService.pendingCount.value).toBe(1)

    registerForcedOfflineReader(() => true)
    const paused = await outboxService.flush()
    expect(paused.synced).toBe(0)
    expect(paused.remaining).toBe(1)
    expect(apiMocks.books.updateInfo).not.toHaveBeenCalled()

    registerForcedOfflineReader(() => false)
    apiMocks.books.updateInfo.mockResolvedValue({ success: true })
    const flushedUser2 = await outboxService.flush()
    expect(flushedUser2.synced).toBe(1)
    expect(apiMocks.books.updateInfo).toHaveBeenCalledExactlyOnceWith(2, { currentPage: 8 })

    // User 1's mutation is still intact and isolated
    localStorage.setItem('insight_uid', '1')
    expect(await outboxService.refreshPendingCount()).toBe(1)
  })

  it('backs off on transient network failures, drops 404 deletes, and marks permanent 4xx errors as failed', async () => {
    await outboxService.enqueueHighlightDelete(55)
    await outboxService.enqueueBookProgress(10, { currentPage: 4 })

    // First flush hits network failure on delete -> stops flush and schedules retry
    apiMocks.highlights.delete.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const first = await outboxService.flush()
    expect(first.synced).toBe(0)
    expect(first.remaining).toBe(2)

    // Reset nextRetryAt for deterministic test of subsequent flush
    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })

    // Delete returns 404 (already deleted -> silently cleaned up), progress returns 400 (permanent -> failed)
    apiMocks.highlights.delete.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { status: 404 }))
    apiMocks.books.updateInfo.mockRejectedValueOnce(Object.assign(new Error('Bad Request'), { status: 400 }))

    const second = await outboxService.flush()
    expect(second.remaining).toBe(0)
    expect(second.failed).toBe(1)

    const failedRows = await offlineDb.outboxMutations.where('[scope+status]').equals(['u1', 'failed']).toArray()
    expect(failedRows).toHaveLength(1)
    expect(failedRows[0].type).toBe('book.progress')
  })

  it('reuses the exact same idempotencyKey across network retries for SRS reviews and highlight creation', async () => {
    await outboxService.enqueueDictionaryReview(201, 3)
    await outboxService.enqueueHighlightCreate(-30, { bookId: 9, text: 'Retry quote', color: 'yellow', pageNum: 1 })

    apiMocks.dictionary.submitReview
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ success: true })
    apiMocks.highlights.create
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        id: 301,
        userId: 1,
        bookId: 9,
        text: 'Retry quote',
        color: 'yellow',
        pageNum: 1,
        createdAt: '2026-01-01',
      })

    // First attempt fails on SRS review
    await outboxService.flush()
    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })

    // Second attempt succeeds on SRS review, fails on highlight create
    await outboxService.flush()
    await offlineDb.outboxMutations.toCollection().modify({ nextRetryAt: 0 })

    // Third attempt succeeds on highlight create
    const finalResult = await outboxService.flush()
    expect(finalResult.remaining).toBe(0)

    expect(apiMocks.dictionary.submitReview).toHaveBeenCalledTimes(2)
    expect(apiMocks.dictionary.submitReview.mock.calls[0][2].idempotencyKey).toBe(apiMocks.dictionary.submitReview.mock.calls[1][2].idempotencyKey)

    expect(apiMocks.highlights.create).toHaveBeenCalledTimes(2)
    expect(apiMocks.highlights.create.mock.calls[0][1].idempotencyKey).toBe(apiMocks.highlights.create.mock.calls[1][1].idempotencyKey)
  })
})

it('replays only the active account’s revision of the same book after a switch', async () => {
  const book = { id: 21, title: 'Shared', currentPage: 1 } as Book
  await offlineService.saveBookInfo(book.id, book)
  await offlineService.saveBooksList([book])
  await outboxService.enqueueBookProgress(book.id, { currentPage: 8 })
  localStorage.setItem('insight_uid', '2')
  await offlineService.saveBookInfo(book.id, book)
  await offlineService.saveBooksList([book])
  await outboxService.enqueueBookProgress(book.id, { currentPage: 3 })
  await outboxService.flush()
  expect(apiMocks.books.updateInfo).toHaveBeenCalledExactlyOnceWith(book.id, { currentPage: 3 })
  expect((await offlineService.getBooksList())?.[0].currentPage).toBe(3)
  localStorage.setItem('insight_uid', '1')
  expect((await outboxService.pendingBookPages()).get(book.id)).toBe(8)
  expect((await offlineService.getBookInfo(book.id))?.currentPage).toBe(8)
  await outboxService.flush()
  expect(apiMocks.books.updateInfo).toHaveBeenLastCalledWith(book.id, { currentPage: 8 })
  expect((await offlineService.getBooksList())?.[0].currentPage).toBe(8)
  expect(await offlineDb.outboxMutations.count()).toBe(0)
})

it('isolates an in-flight replay from a new account’s cache, flush and notifications', async () => {
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<void>()
  const onSynced = vi.fn()
  configureOutboxService({ onSynced })
  apiMocks.dictionary.remove.mockImplementationOnce(() => {
    started.resolve()

    return pending.promise
  })
  await outboxService.enqueueDictionaryRemove('old', 'en', 'ru')
  const old = outboxService.flush()
  await started.promise

  localStorage.setItem('insight_uid', '2')
  outboxService.resetRuntimeState()
  await offlineDb.dictionarySnapshots.put({
    scope: 'u2',
    words: [],
    targetLang: 'ru',
    sizeBytes: 2,
    updatedAt: Date.now(),
  })
  await outboxService.enqueueBookProgress(9, { currentPage: 55 })
  const current = outboxService.flush()
  pending.resolve()
  const [, result] = await Promise.all([old, current])

  expect(result.touchedDomains).toEqual(['books'])
  expect(apiMocks.books.updateInfo).toHaveBeenCalledWith(9, { currentPage: 55 })
  expect(onSynced).toHaveBeenCalledTimes(1)
  expect(onSynced).toHaveBeenCalledWith(expect.objectContaining({ touchedDomains: ['books'] }))
  expect(await offlineDb.dictionarySnapshots.where('scope').equals('u2').count()).toBe(1)
})
