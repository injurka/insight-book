import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { loadLanguageAsync, localePromise } from '~/00.plugins/i18n'
import { acceptAuthSession } from '~/01.shared/services/auth-session.service'
import 'fake-indexeddb/auto'

const mocks = vi.hoisted(() => ({ getPage: vi.fn(), getToc: vi.fn().mockResolvedValue([]), book: {} }))
vi.mock('~/00.plugins/di', () => ({ useRepos: () => ({ book: mocks.book }) }))
vi.mock('~/01.shared/composables/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))
vi.mock('~/01.shared/services/api.service', () => ({ api: { books: mocks } }))

const { DefaultBookRepository } = await import('~/01.shared/repositories/book.repository')

const { offlineDb } = await import('~/01.shared/services/offline-db')

const { configureOfflineService } = await import('~/01.shared/services/offline.service')

const { startWholeBookSync, syncProgress, syncState } = await import('./book-sync.service')

it('reports real evictions and can reopen all pages offline after a successful download', async () => {
  await localePromise
  await loadLanguageAsync('ru')
  setActivePinia(createPinia())
  acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', '1')
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  await Promise.all(offlineDb.tables.map(table => table.clear()))
  configureOfflineService({ maxCacheBytes: 800 })
  mocks.book = new DefaultBookRepository()
  mocks.getPage.mockImplementation(async (id, num) => ({
    type: 'epub',
    bookId: id,
    pageNum: num,
    totalPages: 3,
    content: 'x'.repeat(300),
  }))
  const book = {
    id: 1,
    totalPages: 3,
    type: 'epub',
    coverUrl: null,
    language: 'en',
  }
  const options = { cachePages: true, analyzeSentences: false }
  await startWholeBookSync(book, options)
  expect(syncState.value).toBe('error')
  expect(syncProgress.value.pagesDone).toBe(await offlineDb.bookPages.count())
  expect(syncProgress.value.missing.length).toBeGreaterThan(0)
  configureOfflineService({ maxCacheBytes: 150 * 1024 * 1024 })
  await startWholeBookSync(book, options)
  expect(syncState.value).toBe('finished')
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  mocks.getPage.mockClear()
  offlineDb.close()
  await offlineDb.open()
  const reopened = new DefaultBookRepository()

  for (const page of [1, 2, 3])
    expect((await reopened.getPage(1, page))?.pageNum).toBe(page)

  expect(mocks.getPage).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})
