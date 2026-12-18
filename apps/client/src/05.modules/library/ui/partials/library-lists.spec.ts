import type { Book } from '~/01.shared/types/models'
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import LibraryPersonalGroups from './library-personal-groups.vue'
import LibraryPublicCatalog from './library-public-catalog.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
const bookRepo = vi.hoisted(() => ({ getLocalCovers: vi.fn().mockResolvedValue(new Map()) }))
vi.mock('~/00.plugins/di', () => ({ useRepos: () => ({ book: bookRepo }) }))
vi.mock('../book-card.vue', async () => {
  const { useCardCover } = await import('../../composables/use-card-cover')

  return {
    default: {
      props: ['book'],
      setup: (props: { book: Book }) => ({ cover: useCardCover(() => props.book) }),
      template: '<div class="book-card" :data-cover="cover">{{ book.id }}</div>',
    },
  }
})
vi.mock('@iconify/vue', () => ({ Icon: { template: '<span />' } }))
vi.mock('~/02.kit/atoms/kit-btn/ui', () => ({ KitBtn: { template: '<button><slot /></button>' } }))

it('renders a bounded window for a thousand books and authors', async () => {
  const books = Array.from({ length: 1000 }, (_, id) => ({ id, coverUrl: `/covers/${id}` } as Book))
  const wrapper = mount(LibraryPersonalGroups, {
    props: {
      groups: [{ seriesName: 'books', books }],
      currentView: 'books',
      filtered: false,
    },
  })
  await flushPromises()
  expect(wrapper.findAll('.book-card').length).toBeGreaterThan(0)
  expect(wrapper.findAll('.book-card').length).toBeLessThan(100)
  const mounted = wrapper.findAll('.book-card').map(card => Number(card.text()))
  expect(bookRepo.getLocalCovers).toHaveBeenCalledExactlyOnceWith(mounted)
  const folders = books.map(book => ({ name: String(book.id), count: 1 }))
  await wrapper.setProps({ groups: [{ seriesName: 'authors', folders }], currentView: 'authors' })
  await flushPromises()
  expect(wrapper.findAll('button.folder-item').length).toBeGreaterThan(0)
  expect(wrapper.findAll('button.folder-item').length).toBeLessThan(100)
  await wrapper.get('button.folder-item').trigger('click')
  expect(wrapper.emitted('update:activeFolder')).toEqual([['0']])
  await wrapper.setProps({ groups: [{ seriesName: 'authors', folders: [] }], filtered: true })
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('reset')).toHaveLength(1)
  wrapper.unmount()
})

it('offers retry on failure and filter reset on a successful empty search', async () => {
  const wrapper = mount(LibraryPublicCatalog, {
    props: {
      books: [],
      filtered: true,
      isLoading: false,
      failed: true,
      hasMore: false,
    },
  })
  expect(wrapper.text()).not.toContain('library.noMatches')
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('retry')).toHaveLength(1)
  await wrapper.setProps({ failed: false })
  expect(wrapper.text()).toContain('library.noMatches')
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('reset')).toHaveLength(1)
  wrapper.unmount()
})
