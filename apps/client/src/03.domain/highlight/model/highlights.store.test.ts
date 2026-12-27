import type { Highlight } from '~/01.shared/types/models'
import { PiniaColada, useQueryCache } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { queryKeys, scopedQueryKey, setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { useHighlightsStore } from './highlights.store'

const repo = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), delete: vi.fn(), saveLocalHighlights: vi.fn() }))
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ highlights: repo }) }))

const first = {
  id: 11,
  bookId: 1,
  pageNum: 2,
  color: 'yellow',
  text: 'First',
}
const second = { ...first, id: 22, bookId: 2, text: 'Second' }
const added = { ...first, id: 33 }
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
  pinia = createPinia()
  createApp({ render: () => null }).use(pinia).use(PiniaColada)
  setActivePinia(pinia)
  setAuthQueryScope('quotes')
  repo.list.mockImplementation(async (id: number) => Object.freeze([id === 1 ? first : second]))
})
afterEach(() => disposePinia(pinia))

it('commits a delayed quote to its own book after navigation', async () => {
  const wait = deferred<typeof added>()
  repo.create.mockReturnValueOnce(wait.promise)
  const store = useHighlightsStore()
  await store.fetchHighlights(1)
  const create = store.createHighlight(added)
  await store.fetchHighlights(2)
  wait.resolve(added)
  await create
  expect(store.highlights).toEqual([second])
  expect(repo.saveLocalHighlights).toHaveBeenCalledWith(1, [first, added])
  expect(useQueryCache().getQueryData<Highlight[]>(scopedQueryKey(queryKeys.highlights(1)))).toEqual([first, added])
})

it('removes a quote only from the book active at click time', async () => {
  const wait = deferred<void>()
  repo.delete.mockReturnValueOnce(wait.promise)
  const store = useHighlightsStore()
  await store.fetchHighlights(1)
  const remove = store.deleteHighlight(first.id)
  await store.fetchHighlights(2)
  wait.resolve()
  await remove
  expect(store.highlights).toEqual([second])
  expect(repo.saveLocalHighlights).toHaveBeenCalledWith(1, [])
})

it('drops an in-flight write across logout and login as the same user', async () => {
  const wait = deferred<typeof added>()
  repo.create.mockReturnValueOnce(wait.promise)
  const store = useHighlightsStore()
  await store.fetchHighlights(1)
  const create = store.createHighlight(added)
  await flushPromises()
  setAuthQueryScope(null)
  setAuthQueryScope('quotes')
  wait.resolve(added)
  await create
  expect(repo.saveLocalHighlights).not.toHaveBeenCalled()
  expect(store.highlights).not.toContainEqual(added)
})
