import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick, ref } from 'vue'
import KitScrollArea from './kit-scroll-area.vue'

function mockScrollMetrics(el: HTMLElement, metrics: Partial<{
  scrollHeight: number
  clientHeight: number
  scrollWidth: number
  clientWidth: number
  scrollTop: number
  scrollLeft: number
}>) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight ?? 0 })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight ?? 0 })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth ?? 0 })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth ?? 0 })

  if (metrics.scrollTop !== undefined)
    el.scrollTop = metrics.scrollTop

  if (metrics.scrollLeft !== undefined)
    el.scrollLeft = metrics.scrollLeft
}

describe('kitScrollArea', () => {
  it('renders slot content with default classes', () => {
    const wrapper = mount(KitScrollArea, {
      slots: {
        default: '<div class="content">Hello</div>',
      },
    })

    expect(wrapper.find('.content').text()).toBe('Hello')
    expect(wrapper.classes()).toContain('kit-scroll-area--size-md')
    expect(wrapper.classes()).toContain('kit-scroll-area--orientation-vertical')
  })

  it('syncs viewport element via v-model:viewport for virtual list integrations', async () => {
    const externalRef = ref<HTMLElement | null>(null)
    const wrapper = mount(KitScrollArea, {
      props: {
        'viewport': externalRef.value,
        'onUpdate:viewport': (el: HTMLElement | null) => {
          externalRef.value = el
        },
      },
    })

    await nextTick()
    expect(externalRef.value).toBe(wrapper.find('.kit-scroll-area__viewport').element)

    wrapper.unmount()
    expect(externalRef.value).toBeNull()
  })

  it('shows vertical track only when content overflows and clamps minimum thumb size', async () => {
    const wrapper = mount(KitScrollArea)
    const viewport = wrapper.find('.kit-scroll-area__viewport').element as HTMLElement

    mockScrollMetrics(viewport, {
      clientHeight: 400,
      scrollHeight: 400,
    })
    wrapper.vm.update()
    await nextTick()
    expect(wrapper.find('.kit-scroll-area__track--vertical').exists()).toBe(false)

    // Simulate a large virtual list (~11,000 items)
    mockScrollMetrics(viewport, {
      clientHeight: 400,
      scrollHeight: 1_200_000,
    })
    wrapper.vm.update()
    await nextTick()

    const thumb = wrapper.find('.kit-scroll-area__thumb--vertical')
    expect(thumb.exists()).toBe(true)
    expect(thumb.attributes('style')).toContain('--scroll-thumb-size: 32px')
  })

  it('emits scroll event and updates thumb offset on scroll', async () => {
    const wrapper = mount(KitScrollArea)
    const viewportWrapper = wrapper.find('.kit-scroll-area__viewport')
    const viewport = viewportWrapper.element as HTMLElement

    mockScrollMetrics(viewport, {
      clientHeight: 200,
      scrollHeight: 1000,
      scrollTop: 400,
    })

    await viewportWrapper.trigger('scroll')
    await nextTick()

    expect(wrapper.emitted('scroll')).toHaveLength(1)
    expect(wrapper.classes()).toContain('is-visible')

    const thumb = wrapper.find('.kit-scroll-area__thumb--vertical')
    expect(thumb.exists()).toBe(true)
    // Halfway scrolled: offset should be > 0
    expect(thumb.attributes('style')).not.toContain('--scroll-thumb-offset: 0px')
  })

  it('keeps scrollbar visible when autoHide is false', () => {
    const wrapper = mount(KitScrollArea, {
      props: {
        autoHide: false,
      },
    })

    expect(wrapper.classes()).toContain('is-visible')
  })

  it('updates scrollTop when dragging the vertical thumb', async () => {
    const wrapper = mount(KitScrollArea)
    const viewport = wrapper.find('.kit-scroll-area__viewport').element as HTMLElement

    mockScrollMetrics(viewport, {
      clientHeight: 208,
      scrollHeight: 1008,
      scrollTop: 0,
    })
    wrapper.vm.update()
    await nextTick()

    const thumb = wrapper.find('.kit-scroll-area__thumb--vertical')
    await thumb.trigger('pointerdown', { button: 0, clientY: 10, pointerId: 1 })
    await thumb.trigger('pointermove', { clientY: 90, pointerId: 1 })
    await thumb.trigger('pointerup', { pointerId: 1 })

    expect(viewport.scrollTop).toBeGreaterThan(0)
  })
})
