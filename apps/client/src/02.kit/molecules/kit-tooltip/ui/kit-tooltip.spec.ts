import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import KitTooltip from './kit-tooltip.vue'

describe('kit-tooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers()

    // Mock matchMedia for useMediaQuery('(hover: hover)')
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(query => ({
        matches: query === '(hover: hover)', // return true for hover capability
        media: query,
        onchange: null,
        addListener: vi.fn(), // deprecated
        removeListener: vi.fn(), // deprecated
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const mountTooltip = (props = {}, slots = {}) => {
    return mount(KitTooltip, {
      props,
      slots: {
        default: '<button>Hover me</button>',
        ...slots,
      },
      global: {
        stubs: {
          Teleport: true,
          Transition: true,
        },
      },
    })
  }

  it('toggles details on tap when enabled without hover support', async () => {
    vi.mocked(window.matchMedia).mockReturnValue(window.matchMedia('(hover: none)'))
    const wrapper = mountTooltip({ text: 'Pages', openOnClick: true })
    const button = wrapper.get('button')
    await button.trigger('click')
    expect(wrapper.get('[role="tooltip"]').text()).toBe('Pages')
    await button.trigger('click')
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the trigger slot correctly', () => {
    const wrapper = mountTooltip()
    expect(wrapper.find('.kit-tooltip-trigger').text()).toBe('Hover me')
  })

  it('does not show tooltip initially', () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })
    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('shows tooltip on mouseenter after delay', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')

    // Initially not visible (due to timeout)
    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)

    // Fast-forward timers
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(true)
    expect(wrapper.find('.kit-tooltip-floating').text()).toBe('Tooltip text')
  })

  it('hides tooltip on mouseleave', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(true)

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseleave')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('hides tooltip on click', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(true)

    await wrapper.find('.kit-tooltip-wrapper').trigger('click')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('does not show tooltip on programmatic focus (e.g. dialog autofocus)', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    // Программный фокус (как при автофокусе первой кнопки диалога)
    await wrapper.find('.kit-tooltip-wrapper').trigger('focusin')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('shows tooltip on keyboard focus (Tab navigation)', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    // Клавиатурная навигация: сначала Tab, затем фокус приходит на кнопку
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    await wrapper.find('.kit-tooltip-wrapper').trigger('focusin')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(true)
  })

  it('resets keyboard focus flag on mousedown', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    window.dispatchEvent(new MouseEvent('mousedown'))
    await wrapper.find('.kit-tooltip-wrapper').trigger('focusin')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('does not show tooltip if disabled', async () => {
    const wrapper = mountTooltip({ text: 'Tooltip text', disabled: true })

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('does not show tooltip if text and content slot are empty', async () => {
    const wrapper = mountTooltip() // no text, no content slot

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(false)
  })

  it('renders content slot if provided', async () => {
    const wrapper = mountTooltip({}, { content: '<span class="custom-content">Custom</span>' })

    await wrapper.find('.kit-tooltip-wrapper').trigger('mouseenter')
    vi.runAllTimers()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.kit-tooltip-floating').exists()).toBe(true)
    expect(wrapper.find('.custom-content').exists()).toBe(true)
    expect(wrapper.find('.custom-content').text()).toBe('Custom')
  })

  it('unmounts and calls hide', () => {
    const wrapper = mountTooltip({ text: 'Tooltip text' })
    wrapper.unmount()
  })
})
