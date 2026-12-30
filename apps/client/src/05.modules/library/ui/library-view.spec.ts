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
    updateBookInfo: vi.fn(),
    updateBookCover: vi.fn(),
    fetchPublicBooks: vi.fn(),
  },
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('~/04.features/plugin-slot', () => ({ PluginSlot: { name: 'PluginSlot', template: '<div />' } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => ({ user: { id: 1 }, isSingleMode: false, isAuthRefreshing: false }) }))
vi.mock('~/03.domain/network', () => ({ useNetworkStore: () => ({ effectiveOffline: false }) }))
vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: () => ({ appLanguage: 'ru' }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ success: mocks.success, error: mocks.error }) }))
vi.mock('../store/library.store', () => ({ useLibraryStore: () => reactive(mocks.store) }))
vi.mock('../composables/use-library-display', () => ({
  useLibraryDisplay: () => ({
    searchQuery: ref(''),
    publicTagFilter: ref('all'),
    selectedLang: ref('all'),
    currentView: ref('books'),
    activeFolder: ref(null),
    langOptions: ref([]),
    displayGroups: ref([]),
  }),
}))
vi.mock('~/01.shared/lib/lazy-component', () => ({ lazyComponent: () => ({ props: ['visible', 'book'], emits: ['delete'], template: '<div />' }) }))
vi.mock('./library-header.vue', () => ({ default: { name: 'LibraryHeader', emits: ['update:search'], template: '<div />' } }))
vi.mock('./partials/library-personal-groups.vue', () => ({ default: { name: 'LibraryPersonalGroups', emits: ['editBook'], template: '<div />' } }))
vi.mock('./partials/library-public-catalog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./partials/library-sidebar.vue', () => ({ default: { name: 'LibrarySidebar', emits: ['select'], template: '<div />' } }))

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

it('blocks duplicate saves and permits retry after failure', async () => {
  mocks.store.updateBookInfo.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
  const wrapper = renderView()
  const editor = wrapper.findComponent({ name: 'EditBookModal' })
  const save = () => editor.vm.$emit('save', { id: 42, bookData: { title: 'New' }, coverFile: null })
  save()
  save()
  await flushPromises()
  expect(mocks.store.updateBookInfo).toHaveBeenCalledTimes(1)
  expect(mocks.store.updateBookInfo).toHaveBeenCalledWith(42, { title: 'New' })
  expect(mocks.error).toHaveBeenCalledWith('library.updateError')
  save()
  await flushPromises()
  expect(mocks.success).toHaveBeenCalledWith('library.bookUpdated')
  wrapper.unmount()
})

it('debounces catalog search and refreshes the active query when returning', async () => {
  vi.useFakeTimers()
  const wrapper = renderView()

  try {
    const sidebar = wrapper.findComponent({ name: 'LibrarySidebar' })
    const header = wrapper.findComponent({ name: 'LibraryHeader' })
    sidebar.vm.$emit('select', 'public-catalog')
    await vi.advanceTimersByTimeAsync(1)
    header.vm.$emit('update:search', 'bo')
    await vi.advanceTimersByTimeAsync(150)
    header.vm.$emit('update:search', 'book')
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.store.fetchPublicBooks).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(101)
    expect(mocks.store.fetchPublicBooks).toHaveBeenCalledTimes(2)
    sidebar.vm.$emit('select', 'books')
    await vi.advanceTimersByTimeAsync(1)
    header.vm.$emit('update:search', 'other')
    await vi.advanceTimersByTimeAsync(301)
    sidebar.vm.$emit('select', 'public-catalog')
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.store.fetchPublicBooks).toHaveBeenCalledTimes(3)
    expect(mocks.store.fetchPublicBooks.mock.calls[2]?.[2]).toBe('other')
  }
  finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

it('uploads a cover without sending an empty metadata patch', async () => {
  const wrapper = renderView()
  const file = new File(['cover'], 'cover.png')
  wrapper.findComponent({ name: 'EditBookModal' }).vm.$emit('save', { id: 42, bookData: {}, coverFile: file })
  await flushPromises()
  expect(mocks.store.updateBookCover).toHaveBeenCalledWith(42, file)
  expect(mocks.store.updateBookInfo).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('retries failed metadata without uploading a successful cover twice', async () => {
  const wrapper = renderView()
  const editor = wrapper.findComponent({ name: 'EditBookModal' })
  const file = new File(['cover'], 'cover.png')
  const save = () => editor.vm.$emit('save', { id: 42, bookData: { title: 'New' }, coverFile: file })
  mocks.store.updateBookInfo.mockRejectedValueOnce(new Error('offline'))
  save()
  await flushPromises()
  expect(mocks.error).toHaveBeenCalledWith('library.coverSavedMetadataFailed')
  save()
  await flushPromises()
  expect(mocks.store.updateBookCover).toHaveBeenCalledTimes(1)
  expect(mocks.store.updateBookInfo).toHaveBeenCalledTimes(2)
  expect(mocks.success).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('leaves the draft open after a failed cover upload and skips metadata', async () => {
  const wrapper = renderView()
  wrapper.findComponent({ name: 'LibraryPersonalGroups' }).vm.$emit('editBook', mocks.store.books[0])
  const editor = wrapper.findComponent({ name: 'EditBookModal' })
  mocks.store.updateBookCover.mockRejectedValueOnce(new Error('offline'))
  editor.vm.$emit('save', { id: 42, bookData: { title: 'New' }, coverFile: new File(['cover'], 'cover.png') })
  await flushPromises()
  expect(editor.props('visible')).toBe(true)
  expect(mocks.store.updateBookInfo).not.toHaveBeenCalled()
  expect(mocks.success).not.toHaveBeenCalled()
  wrapper.unmount()
})
