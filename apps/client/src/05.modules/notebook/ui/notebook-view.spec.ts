import { PiniaColada } from '@pinia/colada'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { acceptAuthSession, clearAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { resetAuthContext } from '~/01.shared/lib/auth-context'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import { useBookStore } from '~/03.domain/book'
import { useAuthStore } from '~/03.domain/session'
import NotebookView from './notebook-view.vue'

const book = { id: 123, title: 'Shared book', language: 'en', isPublic: true }
const repos = {
  book: { list: vi.fn().mockResolvedValue([book]) },
  auth: { me: vi.fn() },
  highlights: { list: vi.fn(), update: vi.fn() },
  analysis: { analyze: vi.fn() },
}

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }))
vi.mock('~/03.domain/analysis/speech', () => ({ useTts: () => ({ stop() {}, isPlaying: { value: false }, isLoading: { value: false } }) }))
vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({ useTracking: () => ({ trackEvent: vi.fn() }) }))
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => repos }))
vi.mock('~/03.domain/book', () => import('~/03.domain/book/model/book.store'))
vi.mock('~/02.kit/atoms/kit-hover-reveal-bg/ui', () => ({ KitHoverRevealBg: { template: '<span />' } }))
vi.mock('~/02.kit/atoms/kit-image/ui', () => ({ KitImage: { template: '<span />' } }))
vi.mock('~/02.kit/organisms/kit-prompt/ui', () => ({ KitPrompt: { template: '<span />' } }))
vi.mock('~/04.features/analysis/quote', () => ({ QuoteModal: { props: ['visible', 'initialData'], template: '<span v-if="visible" class="editor">{{ initialData.note }}</span>' } }))
vi.mock('~/04.features/quote-practice', () => ({ QuotePractice: { template: '<span />' } }))
vi.mock('~/05.modules/notebook/ui/modal/quote-analysis-modal.vue', () => ({ default: { template: '<span />' } }))
vi.mock('~/05.modules/notebook/ui/partials/notebook-header.vue', () => ({ default: { template: '<span />' } }))
vi.mock('~/05.modules/notebook/ui/partials/notebook-skeleton.vue', () => ({ default: { template: '<span />' } }))
vi.mock('~/05.modules/notebook/ui/partials/notebook-quote-item.vue', () => ({
  default: {
    props: ['highlight', 'book'],
    template: `<div>
      <p>{{ highlight.note }}</p>
      <button class="edit" @click="$emit('open-edit-modal', highlight)" />
      <button class="translate" @click="$emit('translate-quote', highlight, book)" />
    </div>`,
  },
}))

const profile = (id: number) => ({ id, username: `reader${id}`, role: 'user', email: `reader${id}@example.test` })

function setup() {
  const pinia = createPinia()
  createApp({ render: () => null }).use(pinia).use(PiniaColada)
  const auth = useAuthStore(pinia)

  async function signIn(id: number) {
    repos.auth.me.mockResolvedValue({ mode: 'multi', user: profile(id) })
    await acceptAuthSession({ token: `fixture-${id}` }, undefined, { broadcast: false })
    await auth.checkAuth()
    await flushPromises()
    expect(auth.user?.id).toBe(id)
  }

  return { pinia, auth, signIn }
}

afterEach(() => {
  clearAuthSession({ broadcast: false })
  localStorage.clear()
  setAuthQueryScope(null)
  resetAuthContext()
  vi.clearAllMocks()
})

it('reloads notes after an account switch with the same book and mounted notebook', async () => {
  const { pinia, auth, signIn } = setup()
  await signIn(1)
  const books = useBookStore(pinia)
  await flushPromises()
  expect(books.books.map(b => b.id)).toEqual([book.id])
  repos.highlights.list.mockImplementation(async () => [
    {
      id: auth.user?.id,
      userId: auth.user?.id,
      bookId: book.id,
      note: `note-${auth.user?.id}`,
      text: 'Quote',
    },
  ])
  const view = mount(NotebookView, { global: { plugins: [pinia, PiniaColada] } })

  try {
    await flushPromises()
    expect(view.text()).toContain('note-1')
    auth.expireSession({ broadcast: false })
    await flushPromises()
    expect(view.text()).not.toContain('note-1')
    await signIn(2)
    expect(books.books.map(b => b.id)).toEqual([book.id])
    expect.soft(view.text()).not.toContain('note-1')
    expect(view.text()).toContain('note-2')
  }
  finally {
    view.unmount()
    disposePinia(pinia)
  }
})

it('ignores a notebook request that resolves after another account has loaded', async () => {
  const { pinia, auth, signIn } = setup()
  await signIn(1)
  const first = Promise.withResolvers<unknown[]>()
  repos.highlights.list.mockImplementation(() => auth.user?.id === 1
    ? first.promise
    : Promise.resolve([{ id: 2, bookId: book.id, note: 'note-2', text: 'Quote' }]))
  const view = mount(NotebookView, { global: { plugins: [pinia, PiniaColada] } })

  try {
    await flushPromises()
    expect(repos.highlights.list).toHaveBeenCalled()
    auth.expireSession({ broadcast: false })
    await signIn(2)
    first.resolve([{ id: 1, bookId: book.id, note: 'note-1', text: 'Quote' }])
    await flushPromises()
    expect(view.text()).not.toContain('note-1')
    expect(view.text()).toContain('note-2')
  }
  finally {
    view.unmount()
    disposePinia(pinia)
  }
})

it('clears the quote editor and drops a pending translation before writing to the next account', async () => {
  const { pinia, auth, signIn } = setup()
  await signIn(1)
  const analysis = Promise.withResolvers<{ translation: string }>()
  repos.analysis.analyze.mockReturnValueOnce(analysis.promise)
  repos.highlights.list.mockResolvedValueOnce([{ id: 1, bookId: book.id, note: 'private draft', text: 'Quote' }]).mockResolvedValue([])
  const view = mount(NotebookView, { global: { plugins: [pinia, PiniaColada] } })

  try {
    await flushPromises()
    await view.get('.translate').trigger('click')
    await view.get('.edit').trigger('click')
    expect(view.get('.editor').text()).toContain('private draft')
    expect(repos.analysis.analyze).toHaveBeenCalledOnce()
    auth.expireSession({ broadcast: false })
    await signIn(2)
    analysis.resolve({ translation: 'late result' })
    await flushPromises()
    expect(view.find('.editor').exists()).toBe(false)
    expect(repos.highlights.update).not.toHaveBeenCalled()
  }
  finally {
    view.unmount()
    disposePinia(pinia)
  }
})
