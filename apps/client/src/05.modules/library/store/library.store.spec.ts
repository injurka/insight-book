import type { Book } from '~/01.shared/types/models'
import { PiniaColada, useQueryCache } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { queryKeys, scopedQueryKey, setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { runSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { useLibraryStore } from './library.store'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateInfo: vi.fn(),
  getPublic: vi.fn(),
  getInfo: vi.fn(),
  delete: vi.fn(),
  patchLocalBook: vi.fn(),
  upload: vi.fn(),
  appendMangaChapter: vi.fn(),
  saveLocalToc: vi.fn(),
}))

vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ book: mocks }) }))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => ({ user: { id: 1 }, isSingleMode: false, isAuthRefreshing: false }) }))
vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))
vi.mock('~/03.domain/book/lib/book-cover.service', () => ({
  attachCachedCover: vi.fn().mockResolvedValue(undefined),
  revokeAllBookCoverUrls: vi.fn(),
  revokeBookCoverUrl: vi.fn(),
}))

const book = { id: 42, title: 'Book' } as Book
const otherBook = { id: 43, title: 'Other book' } as Book
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
  mocks.patchLocalBook.mockResolvedValue(undefined)
  mocks.saveLocalToc.mockResolvedValue(undefined)
  pinia = createPinia()
  const app = createApp({ render: () => null })
  app.use(pinia).use(PiniaColada)
  setActivePinia(pinia)
  setAuthQueryScope(`library-test-${Math.random()}`)
  mocks.list.mockResolvedValue([book, otherBook])
})

afterEach(() => disposePinia(pinia))

it('keeps book info visible while refreshing the same book', async () => {
  mocks.getInfo.mockResolvedValue(book)
  const store = useLibraryStore()
  await store.fetchBookInfo(book.id)
  await flushPromises()
  expect(store.hasLoadedBookInfo).toBe(true)

  const refresh = store.fetchBookInfo(book.id)
  expect(store.hasLoadedBookInfo).toBe(true)
  await refresh
  expect(mocks.getInfo).toHaveBeenCalledTimes(2)
})

describe('library book deletion', () => {
  it('waits for deletion and cancels pending book info without refetching the deleted book', async () => {
    let resolveInfo!: (value: Book) => void
    let resolveDelete!: (value: { success: boolean }) => void
    mocks.getInfo.mockImplementation(() => new Promise<Book>((resolve) => {
      resolveInfo = resolve
    }))
    mocks.delete.mockImplementation(() => new Promise((resolve) => {
      resolveDelete = resolve
    }))
    const store = useLibraryStore()
    await flushPromises()
    await store.fetchBookInfo(book.id)
    await flushPromises()
    const signal = mocks.getInfo.mock.calls[0][1].signal as AbortSignal
    expect(store.currentBookInfo).toBeNull()
    expect(signal.aborted).toBe(false)

    const deletion = store.deleteBook(book.id)
    expect(store.isDeletingBook).toBe(true)
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(store.books).toHaveLength(2)
    await store.deleteBook(book.id)
    expect(mocks.delete).toHaveBeenCalledTimes(1)

    mocks.list.mockResolvedValue([otherBook])
    resolveDelete({ success: true })
    await deletion
    resolveInfo(book)
    await flushPromises()

    expect(store.isDeletingBook).toBe(false)
    expect(store.books.map(b => b.id)).toEqual([otherBook.id])
    expect(store.currentBookInfo).toBeNull()
    expect(mocks.getInfo).toHaveBeenCalledTimes(1)
    expect(useQueryCache().getQueryData(scopedQueryKey(queryKeys.books.all))).toEqual([otherBook])
    expect(useQueryCache().getQueryData(scopedQueryKey(queryKeys.books.byId(book.id)))).toBeUndefined()
  })

  it('evicts all languages, highlights and TOC only for the deleted book in this account', async () => {
    const cache = useQueryCache()
    const otherScope = scopedQueryKey([...queryKeys.books.sentenceCoverage(book.id), 'ru'])
    cache.setQueryData(otherScope, 'unrelated')
    setAuthQueryScope('next-reader')
    const keys = [
      [...queryKeys.books.sentenceCoverage(book.id), 'ru'],
      [...queryKeys.books.sentenceCoverage(book.id), 'en'],
      queryKeys.highlights(book.id),
      queryKeys.toc(book.id),
    ].map(key => scopedQueryKey(key))
    const otherId = scopedQueryKey(queryKeys.toc(otherBook.id))

    for (const key of [...keys, otherId])
      cache.setQueryData(key, 'saved')

    const store = useLibraryStore()
    await flushPromises()
    mocks.delete.mockResolvedValue({ success: true })
    mocks.list.mockResolvedValue([otherBook])
    await store.deleteBook(book.id)
    await flushPromises()

    for (const key of keys)
      expect(cache.getQueryData(key)).toBeUndefined()

    expect(cache.getQueryData(otherScope)).toBe('unrelated')
    expect(cache.getQueryData(otherId)).toBe('saved')
  })

  it('does not refetch the details of an unrelated open book', async () => {
    mocks.getInfo.mockResolvedValue(otherBook)
    mocks.delete.mockResolvedValue({ success: true })
    const store = useLibraryStore()
    await flushPromises()
    await store.fetchBookInfo(otherBook.id)
    await flushPromises()
    mocks.list.mockResolvedValue([otherBook])
    await store.deleteBook(book.id)
    await flushPromises()

    expect(store.currentBookInfo?.id).toBe(otherBook.id)
    expect(mocks.getInfo).toHaveBeenCalledTimes(1)
    expect(store.books.map(b => b.id)).toEqual([otherBook.id])
  })

  it('keeps the book in the library and resets loading if deletion fails', async () => {
    mocks.delete.mockRejectedValue(new Error('Deletion failed'))
    const store = useLibraryStore()
    await flushPromises()

    await expect(store.deleteBook(book.id)).rejects.toThrow('Deletion failed')
    expect(store.isDeletingBook).toBe(false)
    expect(store.books.map(b => b.id)).toEqual([book.id, otherBook.id])
  })
})

it('keeps the original title in the list and details after a failed save', async () => {
  const store = useLibraryStore()
  await flushPromises()
  mocks.getInfo.mockResolvedValue({ ...book })
  await store.fetchBookInfo(book.id)
  await flushPromises()
  mocks.updateInfo.mockRejectedValue(new Error('500'))
  await expect(store.updateBookInfo(42, { title: 'unsaved' })).rejects.toThrow('500')
  expect(store.books[0]?.title).toBe('Book')
  expect(store.currentBookInfo.title).toBe('Book')
})

it('ignores stale catalog responses and keeps loaded items on a pagination failure', async () => {
  const store = useLibraryStore()
  let resolve!: (value: unknown) => void
  mocks.getPublic.mockImplementationOnce(() => new Promise((done) => {
    resolve = done
  }))
  const first = store.fetchPublicBooks(1)
  mocks.getPublic.mockResolvedValueOnce({
    data: [otherBook],
    page: 1,
    total: 2,
    limit: 1,
    languages: ['ja', 'en'],
  })
  await store.fetchPublicBooks(1, undefined, 'new')
  resolve({ data: [book], page: 1, total: 1, limit: 1 })
  await first
  expect(store.publicBooks).toEqual([otherBook])
  expect(store.publicLanguages).toEqual(['ja', 'en'])
  mocks.getPublic.mockRejectedValueOnce(new Error('offline'))
  await store.fetchPublicBooks(
    2,
    undefined,
    'new',
    undefined,
    true,
  )
  expect(store.publicError).toBe(true)
  expect(store.publicBooks).toEqual([otherBook])
  expect(store.publicPage).toBe(1)
})

describe('book cache consistency', () => {
  it('discards late details after selecting a different book', async () => {
    const pending = Promise.withResolvers<Book>()
    mocks.getInfo.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(otherBook)
    const store = useLibraryStore()
    await store.fetchBookInfo(book.id)
    await flushPromises()
    await store.fetchBookInfo(otherBook.id)
    await flushPromises()
    pending.resolve(book)
    await flushPromises()
    expect(store.currentBookInfo?.id).toBe(otherBook.id)
    expect(store.hasLoadedBookInfo).toBe(true)
  })

  it('keeps the active account intact when a previous deletion finishes', async () => {
    const pending = Promise.withResolvers<{ success: boolean }>()
    mocks.delete.mockReturnValueOnce(pending.promise)
    const store = useLibraryStore()
    await flushPromises()
    const removal = store.deleteBook(book.id)
    await flushPromises()
    setAuthQueryScope('next-reader')
    await runSessionCleanup()
    await flushPromises()
    pending.resolve({ success: true })
    await removal
    expect(store.books).toEqual([book, otherBook])
    expect(useQueryCache().getQueryData(scopedQueryKey(queryKeys.books.all))).toEqual(store.books)
  })

  it('does not insert an uploaded book into a different session', async () => {
    const pending = Promise.withResolvers<{ success: boolean, book: Book }>()
    mocks.upload.mockReturnValueOnce(pending.promise)
    const store = useLibraryStore()
    await flushPromises()
    const upload = store.uploadBook(new File(['data'], 'test.epub'))
    await flushPromises()
    mocks.list.mockResolvedValue([otherBook])
    setAuthQueryScope('other-account')
    await runSessionCleanup()
    await flushPromises()
    mocks.list.mockRejectedValue(new Error('offline'))
    pending.resolve({ success: true, book })
    await upload
    await flushPromises()
    expect(store.books).toEqual([otherBook])
    expect(useQueryCache().getQueryData(scopedQueryKey(queryKeys.books.all))).toEqual([otherBook])
  })

  it('patches both cached views without modifying a previously returned object', async () => {
    const original = Object.freeze({ ...book })
    mocks.list.mockResolvedValue([original])
    mocks.getInfo.mockResolvedValue(original)
    mocks.updateInfo.mockResolvedValue({ success: true })
    const store = useLibraryStore()
    await store.fetchBookInfo(book.id)
    await flushPromises()
    mocks.list.mockRejectedValue(new Error('offline'))
    mocks.getInfo.mockRejectedValue(new Error('offline'))
    const edit = { title: 'Edited', expected: { title: 'Book' } }
    await store.updateBookInfo(book.id, edit)
    expect(mocks.updateInfo).toHaveBeenCalledWith(book.id, edit)
    expect(store.books[0]).not.toHaveProperty('expected')
    expect(store.currentBookInfo).not.toHaveProperty('expected')
    await flushPromises()
    expect(original.title).toBe('Book')
    expect(store.books[0]?.title).toBe('Edited')
    expect(store.currentBookInfo?.title).toBe('Edited')
    const cache = useQueryCache()
    expect(cache.getQueryData(scopedQueryKey(queryKeys.books.all))).toEqual(store.books)
    expect(cache.getQueryData(scopedQueryKey(queryKeys.books.byId(book.id)))).toEqual(store.currentBookInfo)
    expect(mocks.patchLocalBook).toHaveBeenCalledWith(book.id, expect.objectContaining({ title: 'Edited' }))
  })
})

it('keeps the active book, shelf and details in sync on a backwards turn during a refresh', async () => {
  const { useBookStore } = await import('~/03.domain/book')
  const original = Object.freeze({ ...book, currentPage: 8 })
  mocks.list.mockResolvedValue([original])
  mocks.getInfo.mockResolvedValue(original)
  const shelf = useBookStore()
  await shelf.fetchBookInfo(original.id)
  await flushPromises()
  const pending = Promise.withResolvers<Book[]>()
  mocks.list.mockReturnValueOnce(pending.promise)
  const refresh = shelf.fetchBooks()
  shelf.selectForReading(original)
  shelf.patchBook(book.id, { currentPage: 2 })
  pending.resolve([original])
  await refresh
  expect(original.currentPage).toBe(8)
  expect(shelf.books[0]?.currentPage).toBe(2)
  expect(shelf.currentBookInfo?.currentPage).toBe(2)
  expect(useQueryCache().getQueryData(scopedQueryKey(queryKeys.books.byId(book.id)))).toMatchObject({ currentPage: 2 })
})
