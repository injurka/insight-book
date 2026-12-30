import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import Reader from './reader.vue'

const store = vi.hoisted(() => ({
  currentBook: { id: 1, title: 'Book' },
  currentPage: { bookId: 1, pageNum: 1 },
  isPageLoading: false,
  openBookById: vi.fn(),
  loadPage: vi.fn(),
  closeReader: vi.fn(),
  flushReadingProgress: vi.fn(),
}))

vi.mock('~/05.modules/reader', () => ({ useReaderStore: () => store }))
vi.mock('~/05.modules/reader/views', () => ({ BookReaderView: { template: '<div />' }, MangaReaderView: {} }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@unhead/vue', () => ({ useHead: vi.fn() }))

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.clearAllMocks()
  store.currentBook.id = 1
  store.currentPage = { bookId: 1, pageNum: 1 }
})

async function renderReader() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/reader', name: AppRouteNames.Reader, component: Reader },
      { path: '/', name: AppRouteNames.Home, component: { template: '<div />' } },
    ],
  })
  await router.push('/reader?bookId=1&page=2')
  mount(Reader, { global: { plugins: [router] } })
  await flushPromises()

  return router
}

it('opens a different book and follows Back without a remount', async () => {
  const router = await renderReader()
  await router.push('/reader?bookId=2&page=4')
  store.currentBook.id = 2
  store.currentPage = { bookId: 2, pageNum: 4 }
  router.back()
  await flushPromises()
  expect(store.openBookById.mock.calls).toEqual([[1, 2], [2, 4], [1, 2]])
})

it('loads external page changes once and skips a committed internal turn', async () => {
  const router = await renderReader()
  store.currentPage.pageNum = 3
  await router.replace('/reader?bookId=1&page=3')
  expect(store.loadPage).not.toHaveBeenCalled()
  await router.push('/reader?bookId=1&page=6')
  expect(store.loadPage.mock.calls).toEqual([[1, 6]])
  expect(store.openBookById).toHaveBeenCalledTimes(1)
})

it('ignores a late failure of the previous book', async () => {
  const first = Promise.withResolvers<void>()
  store.openBookById.mockReturnValueOnce(first.promise)
  const router = await renderReader()
  await router.push('/reader?bookId=2&page=4')
  first.reject(new Error('late'))
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/reader?bookId=2&page=4')
})
