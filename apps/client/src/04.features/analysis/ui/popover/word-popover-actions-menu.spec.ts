import type { WordPopoverData } from '~/01.shared/store/analysis/analysis.store'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import WordPopoverActionsMenu from './word-popover-actions-menu.vue'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 7, role: 'user' } as { id: number, role: string } | null },
  network: { effectiveOffline: false },
  locale: { value: 'ru' },
  getWidgets: vi.fn(),
  toast: { warn: vi.fn(), error: vi.fn(), success: vi.fn() },
  analysisRepo: {
    getWordAnalysisVote: vi.fn(),
    setWordAnalysisVote: vi.fn(),
    setWordAnalysisReason: vi.fn(),
  },
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ locale: mocks.locale, t: (key: string) => key }) }))
vi.mock('~/00.plugins/di', () => ({ useRepos: () => ({ analysis: mocks.analysisRepo }) }))
vi.mock('~/00.plugins/plugin-manager', () => ({ pluginManager: { getWidgets: mocks.getWidgets } }))
vi.mock('~/01.shared/store/auth.store', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('~/01.shared/store/network.store', () => ({ useNetworkStore: () => mocks.network }))
vi.mock('~/01.shared/composables/use-toast', () => ({ useToast: () => mocks.toast }))
vi.mock('@iconify/vue', () => ({ Icon: { template: '<span />' } }))

function createPopover(overrides: Partial<WordPopoverData> = {}): WordPopoverData {
  return {
    word: 'quixotic',
    pos: 'adj',
    transcription: 'kwɪkˈsɒtɪk',
    translation: 'непрактично-романтичный',
    targetRect: {} as DOMRect,
    isLoading: false,
    isSaved: false,
    contextSentence: 'A quixotic quest.',
    aiData: {
      transcription: 'kwɪkˈsɒtɪk',
      translation: 'непрактично-романтичный',
      grammarRules: [],
      vocabulary: [],
    },
    analysisLanguages: {
      language: 'en',
      targetLanguage: 'ru',
    },
    ...overrides,
  }
}

function mountMenu(props: {
  popover?: WordPopoverData
  language?: string
  reasonHost?: HTMLElement | null
  isRegenerating?: boolean
} = {}) {
  const reasonHost = props.reasonHost ?? document.createElement('div')
  document.body.appendChild(reasonHost)

  const wrapper = mount(WordPopoverActionsMenu, {
    attachTo: document.body,
    props: {
      popover: props.popover ?? createPopover(),
      language: props.language ?? 'en',
      reasonHost,
      isRegenerating: props.isRegenerating ?? false,
    },
    global: {
      stubs: {
        KitTooltip: { template: '<div><slot /></div>' },
        KitDropdown: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: `
            <div class="kit-dropdown-stub">
              <slot name="activator" :props="{ isOpen: modelValue, toggle: () => $emit('update:modelValue', !modelValue) }" />
              <div v-if="modelValue" class="dropdown-menu-stub"><slot /></div>
            </div>
          `,
        },
      },
    },
  })

  return { wrapper, reasonHost }
}

describe('word-popover-actions-menu', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    mocks.auth.user = { id: 7, role: 'user' }
    mocks.network.effectiveOffline = false
    mocks.locale.value = 'ru'
    mocks.getWidgets.mockReset().mockReturnValue([])
    mocks.toast.warn.mockReset()
    mocks.toast.error.mockReset()
    mocks.analysisRepo.getWordAnalysisVote.mockReset().mockResolvedValue({
      target: { word: 'quixotic', language: 'en', targetLanguage: 'ru', revision: 'rev-1' },
      state: { available: true, vote: null },
    })
    mocks.analysisRepo.setWordAnalysisVote.mockReset().mockResolvedValue({ available: true, vote: 'down' })
    mocks.analysisRepo.setWordAnalysisReason.mockReset().mockResolvedValue({ available: true, vote: 'down', reason: 'meaning' })
  })

  it('opens the overflow menu, emits AI actions, and hides admin regenerate for regular users', async () => {
    const { wrapper } = mountMenu()
    await flushPromises()

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    expect(wrapper.find('.word-popover-menu').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('analysis.regenerateWordAnalysis')

    const items = wrapper.findAll('button[role="menuitem"]')
    await items[0]!.trigger('click')
    expect(wrapper.emitted('aiExamples')).toHaveLength(1)
    expect(wrapper.find('.word-popover-menu').exists()).toBe(false)

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    await wrapper.findAll('button[role="menuitem"]')[1]!.trigger('click')
    expect(wrapper.emitted('freeQuestion')).toHaveLength(1)

    wrapper.unmount()
  })

  it('shows regenerate action for administrators and emits regenerate on click', async () => {
    mocks.auth.user = { id: 1, role: 'admin' }
    const { wrapper } = mountMenu()
    await flushPromises()

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    const regenerateBtn = wrapper.findAll('button[role="menuitem"]').find(btn => btn.text().includes('analysis.regenerateWordAnalysis'))
    expect(regenerateBtn?.exists()).toBe(true)

    await regenerateBtn!.trigger('click')
    expect(wrapper.emitted('regenerate')).toHaveLength(1)
    expect(wrapper.find('.word-popover-menu').exists()).toBe(false)

    wrapper.unmount()
  })

  it('renders matching word-popover:actions plugin widgets with word context and callbacks', async () => {
    const receivedProps: Record<string, unknown>[] = []
    const UniversalPluginBtn = defineComponent({
      props: ['word', 'language', 'contextSentence', 'closeMenu', 'closePopover'],
      setup(props) {
        receivedProps.push({ word: props.word, language: props.language, contextSentence: props.contextSentence })

        return () => h('button', {
          'data-test': 'universal-plugin-btn',
          'class': 'word-popover-menu-item',
          'onClick': () => (props.closePopover as () => void)(),
        }, `Lookup ${props.word}`)
      },
    })
    const ZhOnlyPluginBtn = defineComponent({
      template: '<button data-test="zh-plugin-btn">ZH only</button>',
    })

    mocks.getWidgets.mockReturnValue([
      { pluginId: 'universal', id: 'lookup', component: UniversalPluginBtn, props: {} },
      { pluginId: 'zh-tool', id: 'radicals', component: ZhOnlyPluginBtn, props: { bookLanguage: 'zh' } },
    ])

    const { wrapper } = mountMenu({ language: 'en' })
    await flushPromises()

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    expect(wrapper.find('[data-test="universal-plugin-btn"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="zh-plugin-btn"]').exists()).toBe(false)
    expect(receivedProps[0]).toEqual({
      word: 'quixotic',
      language: 'en',
      contextSentence: 'A quixotic quest.',
    })

    await wrapper.get('[data-test="universal-plugin-btn"]').trigger('click')
    expect(wrapper.emitted('closePopover')).toHaveLength(1)

    wrapper.unmount()
  })

  it('supports inline rating inside the menu and opens reasons inside reasonHost on downvote', async () => {
    const { wrapper, reasonHost } = mountMenu()
    await flushPromises()

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    const poorBtn = wrapper.get('button[aria-label="analysis.wordAnalysisVoteDown"]')
    await poorBtn.trigger('click')
    await flushPromises()

    expect(mocks.analysisRepo.setWordAnalysisVote).toHaveBeenCalledOnce()
    expect(wrapper.find('.word-popover-menu').exists()).toBe(false)
    expect(reasonHost.querySelector('.reasons')).not.toBeNull()

    const firstReasonChip = reasonHost.querySelector<HTMLButtonElement>('.reason-chip')
    expect(firstReasonChip).not.toBeNull()
    firstReasonChip!.click()
    await flushPromises()

    expect(mocks.analysisRepo.setWordAnalysisReason).toHaveBeenCalledOnce()
    expect(reasonHost.querySelector('.reasons')).toBeNull()

    wrapper.unmount()
  })

  it('closes menu via closeOverlay without closing popover', async () => {
    const { wrapper } = mountMenu()
    await flushPromises()

    await wrapper.get('button[aria-label="analysis.moreActions"]').trigger('click')
    expect(wrapper.find('.word-popover-menu').exists()).toBe(true)

    const closed = (wrapper.vm as unknown as { closeOverlay: () => boolean }).closeOverlay()
    await flushPromises()

    expect(closed).toBe(true)
    expect(wrapper.find('.word-popover-menu').exists()).toBe(false)
    expect((wrapper.vm as unknown as { closeOverlay: () => boolean }).closeOverlay()).toBe(false)

    wrapper.unmount()
  })
})
