import type { Book } from '~/01.shared/types/models'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import EditBookModal from './edit-book-modal.vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@iconify/vue', () => ({
  Icon: defineComponent({
    name: 'Icon',
    props: ['icon'],
    template: '<span class="icon-mock" />',
  }),
}))

vi.mock('~/03.domain/session', () => ({
  useAuthStore: () => ({ isSingleMode: false, user: { id: 1 } }),
}))

vi.mock('~/03.domain/network', () => ({
  useNetworkStore: () => ({ effectiveOffline: false }),
}))

vi.mock('~/01.shared/composables/use-toast', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), warn: vi.fn() }),
}))

const suggestMetadata = vi.fn()
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ book: { suggestMetadata } }) }))

const updateBookInfoMock = vi.fn()
const fetchBooksMock = vi.fn()

vi.mock('../../store/library.store', () => ({
  useLibraryStore: () => ({
    books: [],
    updateBookInfo: updateBookInfoMock,
    fetchBooks: fetchBooksMock,
  }),
}))

const KitBtnStub = defineComponent({
  name: 'KitBtn',
  inheritAttrs: false,
  props: {
    appendIcon: String,
    color: String,
    density: String,
    disabled: Boolean,
    icon: String,
    loading: Boolean,
    prependIcon: String,
    ripple: Boolean,
    size: String,
    type: String,
    variant: String,
  },
  emits: ['click'],
  template: '<button class="kit-btn-stub" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>',
})

const KitDialogStub = defineComponent({
  name: 'KitDialog',
  props: {
    icon: String,
    maxWidth: Number,
    title: String,
    visible: Boolean,
  },
  emits: ['update:visible'],
  template: '<div class="kit-dialog-stub"><slot /><slot name="footer" /></div>',
})

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 42,
    title: 'Test book',
    author: 'Author',
    coverUrl: null,
    filePath: '',
    language: 'en',
    totalPages: 1,
    currentPage: 1,
    createdAt: '2026-01-01 00:00:00',
    publicStatus: 'private',
    isPublic: false,
    isFavorite: false,
    status: 'reading',
    ...overrides,
  } as Book
}

function mountModal(book: Book) {
  return mount(EditBookModal, {
    props: { visible: true, book },
    global: {
      stubs: {
        KitCheckbox: true,
        KitDialog: KitDialogStub,
        KitImage: true,
        KitInput: true,
        KitPrompt: true,
        KitSelect: true,
        KitBtn: KitBtnStub,
      },
    },
  })
}

function publishButton(wrapper: ReturnType<typeof mountModal>) {
  return wrapper.find('.publish-action .kit-btn-stub')
}

function saveButton(wrapper: ReturnType<typeof mountModal>) {
  return wrapper.findAll('.kit-btn-stub').find(btn => btn.text().includes('dictionary.save'))
}

describe('edit-book-modal publish request', () => {
  beforeEach(() => {
    updateBookInfoMock.mockReset().mockResolvedValue({ success: true })
    fetchBooksMock.mockReset().mockResolvedValue(undefined)
  })

  it('sends the publish request immediately, without requiring the save button', async () => {
    const wrapper = mountModal(makeBook())

    await publishButton(wrapper).trigger('click')
    await flushPromises()

    expect(updateBookInfoMock).toHaveBeenCalledWith(42, { publicStatus: 'pending' })
    expect(wrapper.emitted('save')).toBeFalsy()
    expect(wrapper.find('.status-pill').text()).toContain('library.publicStatusPending')
  })

  it('rolls the status back when the publish request fails', async () => {
    updateBookInfoMock.mockRejectedValueOnce(new Error('Cannot edit public book'))

    const wrapper = mountModal(makeBook())

    await publishButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.find('.status-pill').text()).toContain('library.publicStatusPrivate')
    expect(fetchBooksMock).toHaveBeenCalled()
  })

  it('cancels a pending request straight from the block', async () => {
    const wrapper = mountModal(makeBook({ publicStatus: 'pending' }))

    await publishButton(wrapper).trigger('click')
    await flushPromises()

    expect(updateBookInfoMock).toHaveBeenCalledWith(42, { publicStatus: 'private' })
    expect(wrapper.find('.status-pill').text()).toContain('library.publicStatusPrivate')
  })

  it('never submits the publication command twice', async () => {
    const wrapper = mountModal(makeBook())

    await publishButton(wrapper).trigger('click')
    await flushPromises()

    await saveButton(wrapper)!.trigger('click')
    await wrapper.vm.$nextTick()

    const payload = wrapper.emitted('save')

    expect(payload).toBeTruthy()
    expect(payload![0][0]).not.toHaveProperty('bookData.currentPage')
    expect(payload![0][0]).toEqual({ id: 42, bookData: {}, coverFile: null })
  })

  it.each(['private', 'pending', 'rejected'] as const)('sends only the changed title for a %s book', async (publicStatus) => {
    const wrapper = mountModal(makeBook({ publicStatus, language: 'jp', createdAt: '2026-01-01 10:11:59' }))
    wrapper.findAllComponents({ name: 'KitInput' })[0]!.vm.$emit('update:modelValue', 'Rename')
    await saveButton(wrapper)!.trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({ id: 42, bookData: { title: 'Rename', expected: { title: 'Test book' } }, coverFile: null })
  })

  it('discards unsaved changes on reopening the same book', async () => {
    const wrapper = mountModal(makeBook())
    wrapper.findAllComponents({ name: 'KitInput' })[0]!.vm.$emit('update:modelValue', 'Abandoned')
    await wrapper.setProps({ visible: false })
    await wrapper.setProps({ visible: true })
    await saveButton(wrapper)!.trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({ id: 42, bookData: {}, coverFile: null })
  })

  it('blocks blank titles and allows correcting a legacy empty title', async () => {
    const wrapper = mountModal(makeBook({ title: '' }))
    const title = wrapper.findAllComponents({ name: 'KitInput' })[0]!
    title.vm.$emit('update:modelValue', '   ')
    await wrapper.vm.$nextTick()
    expect(saveButton(wrapper)!.attributes('disabled')).toBeDefined()
    title.vm.$emit('update:modelValue', 'A title')
    await wrapper.vm.$nextTick()
    await saveButton(wrapper)!.trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ bookData: { title: 'A title', expected: { title: '' } } })
  })

  it('keeps personal reading preferences editable on a published book and locks its content', async () => {
    const wrapper = mountModal(makeBook({ publicStatus: 'public', isPublic: true }))
    expect(wrapper.get('.edit-cover-button').attributes('disabled')).toBeDefined()
    expect(wrapper.find('input[type=file]').exists()).toBe(false)
    expect(wrapper.get('#edit-book-title').attributes('disabled')).toBeDefined()
    expect(wrapper.get('#edit-book-author').attributes('disabled')).toBeDefined()
    expect(wrapper.get('#edit-book-collection').attributes('disabled')).toBeUndefined()
    const favorite = wrapper.getComponent({ name: 'KitCheckbox' })
    expect(favorite.attributes('disabled')).toBeUndefined()
    favorite.vm.$emit('update:modelValue', true)
    await wrapper.vm.$nextTick()
    await saveButton(wrapper)!.trigger('click')
    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({
      id: 42,
      bookData: { isFavorite: true, expected: { isFavorite: false } },
      coverFile: null,
    })
  })
})

it('previews AI suggestions and only persists the draft on explicit save', async () => {
  suggestMetadata.mockResolvedValueOnce({ title: 'New title', author: 'Creator', textDirection: 'v_rtl' })
  const book = makeBook({ type: 'manga' })
  const wrapper = mountModal(book)
  const button = (key: string) => wrapper.findAll('button').find(btn => btn.text().includes(key))!

  await button('library.fillMetadata').trigger('click')
  await flushPromises()
  expect(suggestMetadata).toHaveBeenCalledWith(42)
  const title = wrapper.get('.identity-fields .form-field:first-child .suggestion')
  expect(title.text()).toBe('New title')
  await title.trigger('click')
  expect(title.attributes('aria-pressed')).toBe('false')
  wrapper.findAllComponents({ name: 'KitInput' })[1]!.vm.$emit('update:modelValue', 'Manual author')
  await wrapper.vm.$nextTick()
  expect(wrapper.get('.identity-fields .form-field:last-child .suggestion').attributes('aria-pressed')).toBe('false')
  await button('library.applyMetadata').trigger('click')
  expect(wrapper.emitted('save')).toBeUndefined()
  expect(book.title).toBe('Test book')
  await saveButton(wrapper)!.trigger('click')
  expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({
    id: 42,
    bookData: { author: 'Manual author', textDirection: 'v_rtl', expected: { author: 'Author', textDirection: null } },
    coverFile: null,
  })
})

it('requires explicit selection of a manga volume before applying suggestions', async () => {
  suggestMetadata.mockResolvedValueOnce({ series: 'Series', seriesNumber: 1 })
  const wrapper = mountModal(makeBook({ type: 'manga' }))
  await wrapper.get('.ai-tools button').trigger('click')
  await flushPromises()
  expect(wrapper.get('.metadata-grid .form-field:last-child .suggestion').attributes('aria-pressed')).toBe('false')
  await wrapper.get('.ai-tools button').trigger('click')
  await saveButton(wrapper)!.trigger('click')
  const payload = wrapper.emitted('save')?.[0]?.[0]
  expect(payload).toMatchObject({ bookData: { series: 'Series' } })
  expect(payload).not.toHaveProperty('bookData.seriesNumber')
})
