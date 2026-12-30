import { PiniaColada, useQueryCache } from '@pinia/colada'
import { flushPromises } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, reactive } from 'vue'
import { deferred } from '~/01.shared/composables/__tests__/helpers'
import { queryKeys, scopedQueryKey, setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { useDecksStore } from './decks.store'

const settings = reactive({ appLanguage: 'ru' })
const repo = vi.hoisted(() => ({
  getDecks: vi.fn(),
  deleteDeck: vi.fn(),
  updateDeck: vi.fn(),
  createDeck: vi.fn(),
  saveLocalDecks: vi.fn(),
}))
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ dictionary: repo }) }))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => ({ user: { id: 1 } }) }))
vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: () => settings }))
const toastError = vi.fn()
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ success: vi.fn(), error: toastError }) }))
vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))

const deck = Object.freeze({ id: 1, name: 'Before', language: 'en' })
let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
  settings.appLanguage = 'ru'
  pinia = createPinia()
  createApp({ render: () => null }).use(pinia).use(PiniaColada)
  setActivePinia(pinia)
  setAuthQueryScope('decks')
  repo.getDecks.mockResolvedValue(Object.freeze([deck]))
})
afterEach(() => disposePinia(pinia))

it('replaces query data without mutating an earlier deck snapshot', async () => {
  const store = useDecksStore()
  await flushPromises()
  const key = scopedQueryKey([...queryKeys.decks.all, 'ru'])
  const original = useQueryCache().getQueryData(key)
  const updated = [{ ...deck, name: 'After' }]
  repo.getDecks.mockResolvedValue(updated)
  await store.updateDeck(1, 'After')
  expect(repo.saveLocalDecks).toHaveBeenCalledWith(updated)
  expect(original).toEqual([deck])
  expect(store.decks).toEqual(updated)
})

it.each(['account', 'language'])('drops a late deck after a change of %s', async (change) => {
  const wait = deferred<typeof deck>()
  repo.createDeck.mockReturnValueOnce(wait.promise)
  const store = useDecksStore()
  await flushPromises()
  const save = store.createDeck('Before', 'en')
  await flushPromises()

  if (change === 'language')
    settings.appLanguage = 'de'
  else
    setAuthQueryScope('other')

  wait.resolve(deck)
  await save
  expect(repo.saveLocalDecks).not.toHaveBeenCalled()
})

it('keeps a deck when its words still need to sync', async () => {
  const store = useDecksStore()
  await flushPromises()
  repo.deleteDeck.mockRejectedValueOnce({ code: 'DICTIONARY_SYNC_PENDING' })
  expect(await store.deleteDeck(deck.id, 'delete_all')).toBe(false)
  expect(store.decks).toEqual([deck])
  expect(toastError).toHaveBeenCalledOnce()
  expect(repo.saveLocalDecks).not.toHaveBeenCalled()
})
