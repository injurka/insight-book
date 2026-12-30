import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { setAuthQueryScope } from '~/01.shared/lib/query-keys'
import OfflineBadge from './offline-badge.vue'

const retryFailed = vi.hoisted(() => vi.fn())
vi.mock('~/00.infrastructure/outbox/outbox.service', async () => {
  const { ref } = await import('vue')

  return {
    failedByType: ref(new Map([['highlights.create', 1]])),
    failedOutboxCount: ref(1),
    legacyDictionaryCount: ref(0),
    conflictedChangesCount: ref(1),
    isOutboxSyncing: ref(false),
    conflictedHighlightDrafts: ref([{
      id: 8,
      bookId: 7,
      text: 'Original quote',
      note: 'Local note',
      translation: 'Draft translation',
      pageNum: 2,
      color: '#ccc',
    }]),
    outboxService: { retryFailed },
  }
})
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: () => ({ appLanguage: 'ru' }) }))
vi.mock('~/02.kit/atoms/kit-btn/ui', () => ({ KitBtn: { template: '<button><slot /></button>' } }))
vi.mock('~/02.kit/organisms/kit-dialog/ui', () => ({
  KitDialog: { props: ['visible'], template: '<div v-if="visible"><slot /><footer><slot name="footer" /></footer></div>' },
}))

it('shows a conflicted draft before discard, allows a copy, and closes on account change', async () => {
  const pinia = createPinia()
  setAuthQueryScope('first')
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const view = mount(OfflineBadge, { global: { plugins: [pinia], stubs: { teleport: true, transition: true } } })

  try {
    await view.get('[aria-label="network.retryBtn"]').trigger('click')
    expect(confirm).not.toHaveBeenCalled()
    expect(retryFailed).not.toHaveBeenCalled()
    const draft = view.get('.quote-draft')
    expect(draft.text()).toContain('Local note')
    await draft.get('button').trigger('click')
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('Draft translation'))
    await view.get('footer button').trigger('click')
    expect(retryFailed).toHaveBeenCalledWith(undefined, false)
    confirm.mockReturnValue(true)
    await view.get('footer button').trigger('click')
    expect(retryFailed).toHaveBeenLastCalledWith(undefined, true)
    setAuthQueryScope('second')
    await flushPromises()
    expect(view.text()).not.toContain('Local note')
  }
  finally {
    view.unmount()
    disposePinia(pinia)
    setAuthQueryScope(null)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
