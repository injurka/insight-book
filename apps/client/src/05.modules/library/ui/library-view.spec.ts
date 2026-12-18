import type { Book } from '~/01.shared/types/models'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { KitPrompt } from '~/02.kit/organisms/kit-prompt/ui'
import LibraryView from './library-view.vue'

const mocks = vi.hoisted(() => ({
  store: {
    books: [{ id: 42, userId: 1 }] as Book[],
    publicBooks: [] as Book[],
    isInitialized: true,
    isLoading: false,
    isDeletingBook: false,
    deleteBook: vi.fn(),
  },
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('~/01.shared/store/auth.store', () => ({ useAuthStore: () => ({ user: { id: 1 }, isSingleMode: false, isAuthRefreshing: false }) }))
vi.mock('~/01.shared/store/settings.store', () => ({ useGlobalSettingsStore: () => ({ appLanguage: 'ru' }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ success: mocks.success, error: mocks.error }) }))
vi.mock('../store/library.store', () => ({ useLibraryStore: () => reactive(mocks.store) }))
vi.mock('../composables/use-library-display', () => ({
  useLibraryDisplay: () => ({
    searchQuery: ref(''),
    selectedLang: ref('all'),
    currentView: ref('books'),
    activeFolder: ref(null),
    langOptions: ref([]),
    displayGroups: ref([]),
  }),
}))
vi.mock('~/01.shared/lib/lazy-component', () => ({ lazyComponent: () => ({ props: ['visible', 'book'], emits: ['delete'], template: '<div />' }) }))
vi.mock('~/07.views/book.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./library-header.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./partials/library-personal-groups.vue', () => ({ default: { name: 'LibraryPersonalGroups', emits: ['editBook'], template: '<div />' } }))
vi.mock('./partials/library-public-catalog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./partials/library-sidebar.vue', () => ({ default: { template: '<div />' } }))

function renderView() {
  return shallowMount(LibraryView, { global: { stubs: { RouterLink: true } } })
}

beforeEach(() => {
  vi.clearAllMocks()
  reactive(mocks.store).isDeletingBook = false
})

describe('library delete confirmation', () => {
  it.each([false, true])('waits for success and shows the right notification (hide=%s)', async (hide) => {
    let resolveDelete!: () => void
    const store = reactive(mocks.store)
    store.deleteBook.mockImplementation(async () => {
      store.isDeletingBook = true
      await new Promise<void>((resolve) => {
        resolveDelete = resolve
      })
      store.isDeletingBook = false
    })
    const wrapper = renderView()
    wrapper.findComponent({ name: 'LibraryPersonalGroups' }).vm.$emit('editBook', { id: 42, userId: hide ? 2 : 1 })
    await flushPromises()
    const prompt = wrapper.findComponent(KitPrompt)

    if (!hide) {
      const editor = wrapper.findComponent({ name: 'EditBookModal' })
      editor.vm.$emit('delete', 42)
      await flushPromises()
    }

    expect(prompt.props('visible')).toBe(true)
    expect(prompt.props('closeOnSubmit')).toBe(false)
    prompt.vm.$emit('submit', '')
    await flushPromises()
    expect(prompt.props('visible')).toBe(true)
    expect(prompt.props('loading')).toBe(true)
    expect(prompt.props('confirmText')).toBe(hide ? 'library.hidingBook' : 'library.deletingBook')
    expect(mocks.success).not.toHaveBeenCalled()
    prompt.vm.$emit('submit', '')
    expect(store.deleteBook).toHaveBeenCalledTimes(1)
    resolveDelete()
    await flushPromises()

    expect(prompt.props('visible')).toBe(false)
    expect(mocks.success).toHaveBeenCalledWith(hide ? 'library.bookHidden' : 'library.bookDeleted')
    wrapper.unmount()
  })

  it('keeps the confirmation open after a transport failure so it can be retried', async () => {
    const store = reactive(mocks.store)
    store.deleteBook.mockRejectedValue(new Error('Timeout'))
    const wrapper = renderView()
    wrapper.findComponent({ name: 'LibraryPersonalGroups' }).vm.$emit('editBook', { id: 42, userId: 2 })
    await flushPromises()
    const prompt = wrapper.findComponent(KitPrompt)
    prompt.vm.$emit('submit', '')
    await flushPromises()
    expect(prompt.props('visible')).toBe(true)
    expect(prompt.props('loading')).toBe(false)
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.error).toHaveBeenCalledWith('library.deleteError')
    wrapper.unmount()
  })
})
