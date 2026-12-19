import type { Book } from '~/01.shared/types/models'
import { PiniaColada, useQueryCache } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { queryKeys, scopedQueryKey, setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { useLibraryStore } from './library.store'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateInfo: vi.fn(),
  getPublic: vi.fn(),
  getInfo: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('~/00.plugins/di', () => ({ useRepos: () => ({ book: mocks }) }))
vi.mock('~/01.shared/store/auth.store', () => ({ useAuthStore: () => ({ user: { id: 1 }, isSingleMode: false, isAuthRefreshing: false }) }))
vi.mock('~/01.shared/composables/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))
vi.mock('../services/book-sync.service', () => ({ cancelSync: vi.fn(), startWholeBookSync: vi.fn() }))
vi.mock('../services/book-cover.service', () => ({
  attachCachedCover: vi.fn().mockResolvedValue(undefined),
  revokeAllBookCoverUrls: vi.fn(),
  revokeBookCoverUrl: vi.fn(),
}))

const book = { id: 42, title: 'Book' } as Book
const otherBook = { id: 43, title: 'Other book' } as Book
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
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
  store.currentBookInfo = { ...book }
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
