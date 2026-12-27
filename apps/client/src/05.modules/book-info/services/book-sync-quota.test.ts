import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { acceptAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { loadLanguageAsync, localePromise } from '~/01.shared/locales/i18n'
import 'fake-indexeddb/auto'

const mocks = vi.hoisted(() => ({ getPage: vi.fn(), getToc: vi.fn().mockResolvedValue([]), book: {} }))
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ book: mocks.book }) }))
vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))
vi.mock('~/00.infrastructure/http/api.service', () => ({ api: { books: mocks } }))

const { createBookRepository } = await import('~/03.domain/book/api')

const { offlineDb } = await import('~/00.infrastructure/database/offline-db')

const { configureOfflineService } = await import('~/00.infrastructure/database/offline.service')

const { useBookSync } = await import('./book-sync.service')

it('reports real evictions and can reopen all pages offline after a successful download', async () => {
  await localePromise
  await loadLanguageAsync('ru')
  setActivePinia(createPinia())
  acceptAuthSession({ token: 'test' }, undefined, { broadcast: false })
  localStorage.setItem('insight_uid', '1')
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  await Promise.all(offlineDb.tables.map(table => table.clear()))
  configureOfflineService({ maxCacheBytes: 800 })
  mocks.book = createBookRepository()
  const { startWholeBookSync, syncProgress, syncState } = useBookSync()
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
  const reopened = createBookRepository()

  for (const page of [1, 2, 3])
    expect((await reopened.getPage(1, page))?.pageNum).toBe(page)

  expect(mocks.getPage).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})
