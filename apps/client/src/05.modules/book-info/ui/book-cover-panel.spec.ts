import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import BookCoverPanel from './book-cover-panel.vue'

const mocks = vi.hoisted(() => ({
  auth: { user: null as { id: number } | null, isSingleMode: false },
  router: { push: vi.fn(), replace: vi.fn() },
  library: {
    currentBookInfo: {
      id: 37,
      userId: 7,
      currentPage: 12,
      isPublic: false,
      publicStatus: 'private',
      type: 'manga',
    },
    updateBookCover: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({ useRouter: () => mocks.router }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('~/03.domain/network', () => ({ useNetworkStore: () => ({ effectiveOffline: false }) }))
vi.mock('~/03.domain/session', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ warn: vi.fn() }) }))
vi.mock('~/03.domain/book', () => ({ useBookStore: () => mocks.library }))
vi.mock('~/04.features/manage-book', () => ({ useBookManagementStore: () => mocks.library }))
vi.mock('~/02.kit/atoms/kit-btn/ui', () => ({ KitBtn: { template: '<button><slot /></button>' } }))
vi.mock('~/02.kit/atoms/kit-image/ui', () => ({ KitImage: { template: '<span />' } }))
vi.mock('~/02.kit/molecules/kit-tooltip/ui', () => ({ KitTooltip: { template: '<slot />' } }))
vi.mock('@iconify/vue', () => ({ Icon: { template: '<span />' } }))

describe('book cover permissions', () => {
  it.each([[true, 'private'], [false, 'public']] as const)('locks published covers and new chapters for the owner (%s, %s)', (isPublic, publicStatus) => {
    mocks.auth.user = { id: 7 }
    const book = mocks.library.currentBookInfo
    mocks.library.currentBookInfo = { ...book, isPublic, publicStatus }
    const wrapper = mount(BookCoverPanel)
    mocks.library.currentBookInfo = book
    expect(wrapper.find('input[type=file]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('bookInfo.addPages')
    expect(wrapper.get('.primary-action-btn').text()).toBe('bookInfo.continueReading')
    wrapper.unmount()
  })

  it.each([null, { id: 8 }])('prevents cover edits for %j and preserves the reading target', async (user) => {
    mocks.auth.user = user
    const wrapper = mount(BookCoverPanel)
    expect(wrapper.find('input[type=file]').exists()).toBe(false)
    expect(wrapper.get('.cover-wrapper').attributes('role')).toBeUndefined()
    const primary = wrapper.get('.primary-action-btn')
    await primary.trigger('click')

    if (!user) {
      expect(primary.text()).toBe('bookInfo.loginAndRead')
      expect(mocks.router.push).toHaveBeenCalledWith({ path: AppRoutePaths.SignIn, query: { bookId: 37 } })
    }
    else {
      expect(mocks.router.replace).toHaveBeenCalledWith({ path: AppRoutePaths.Reader, query: { bookId: 37, page: 12 } })
    }

    wrapper.unmount()
  })

  it('opens the file picker with the keyboard for the owner', async () => {
    mocks.auth.user = { id: 7 }
    const wrapper = mount(BookCoverPanel)
    const picker = vi.spyOn(wrapper.get('input').element, 'click').mockImplementation(() => {})
    const cover = wrapper.get('.cover-wrapper[role=button]')
    await cover.trigger('keydown.enter')
    await cover.trigger('keydown.space')
    expect(picker).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
