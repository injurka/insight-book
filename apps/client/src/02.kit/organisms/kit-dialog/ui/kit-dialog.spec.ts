/* eslint-disable no-restricted-globals */
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { useBackHandler } from '~/01.shared/composables/use-back-handler'
import KitDialog from './kit-dialog.vue'

// Mock dependencies
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()

  return {
    ...actual,
    useDraggable: () => ({
      x: { value: 0 },
      y: { value: 0 },
      style: { value: '' },
    }),
  }
})

vi.mock(import('../composables/use-dialog-history'), async importOriginal => ({
  ...await importOriginal(),
  useDialogHistory: () => ({ isTopDialog: () => true }),
}))

vi.mock('../composables/use-dialog-resize', () => ({
  useDialogResize: () => ({
    dialogWidth: { value: 700 },
    dialogHeight: { value: 'auto' },
    hasResized: { value: false },
    startResize: vi.fn(),
    resetResize: vi.fn(),
  }),
}))

vi.mock('../composables/use-dialog-swipe', () => ({
  useDialogSwipe: () => ({
    isMobile: { value: false },
    isSwiping: { value: false },
    direction: { value: 'down' },
    swipeOffset: { value: 0 },
  }),
}))

describe('kit-dialog.vue', () => {
  enableAutoUnmount(afterEach)

  const createWrapper = (props = {}, slots = {}, options: { provide?: Record<string, unknown> } = {}) => {
    return mount(KitDialog, {
      attachTo: document.body,
      props: {
        visible: true,
        ...props,
      },
      slots,
      global: {
        provide: options.provide,
        stubs: {
          Teleport: true,
          Transition: true,
          Icon: true,
          DialogResizeHandles: true,
        },
      },
    })
  }

  it.each([true, false])('focuses, handles Back and restores focus with initial visibility %s', async (visible) => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const { triggerBack } = useBackHandler()
    const wrapper = createWrapper({ visible }, { default: '<input disabled><input id="target">' })

    if (!visible)
      await wrapper.setProps({ visible: true })

    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('#target').element)
    expect(triggerBack()).toBe(true)
    expect(wrapper.emitted('update:visible')).toEqual([[false]])

    if (!visible)
      await wrapper.setProps({ visible: false })

    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
    expect(triggerBack()).toBe(false)
    opener.remove()
  })

  it('renders correctly when visible is true', () => {
    const wrapper = createWrapper({ title: 'Test Title' })
    expect(wrapper.find('.dialog-root').exists()).toBe(true)
    expect(wrapper.html()).toContain('Test Title')
  })

  it('does not render when visible is false', () => {
    const wrapper = createWrapper({ visible: false })
    expect(wrapper.find('.dialog-root').exists()).toBe(false)
  })

  it('emits update:visible when close button is clicked', async () => {
    const wrapper = createWrapper()
    const closeBtn = wrapper.find('.close-button')
    await closeBtn.trigger('click')

    expect(wrapper.emitted('update:visible')).toBeTruthy()
    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false])
  })

  it('emits update:visible when close button is clicked even if persistent', async () => {
    const wrapper = createWrapper({ persistent: true })
    const closeBtn = wrapper.find('.close-button')
    expect(closeBtn.attributes('disabled')).toBeUndefined()
    await closeBtn.trigger('click')

    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false])
  })

  it('renders default slot content', () => {
    const wrapper = createWrapper({}, { default: '<div class="test-slot">Slot Content</div>' })
    expect(wrapper.find('.test-slot').exists()).toBe(true)
    expect(wrapper.html()).toContain('Slot Content')
  })

  it('closes on overlay click if not persistent', async () => {
    const wrapper = createWrapper({ persistent: false })
    const overlay = wrapper.find('.dialog-overlay')
    await overlay.trigger('mousedown', { offsetX: 0, offsetY: 0 })
    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false])
  })

  it('does not close on overlay click if persistent', async () => {
    const wrapper = createWrapper({ persistent: true })
    const overlay = wrapper.find('.dialog-overlay')
    await overlay.trigger('mousedown', { offsetX: 0, offsetY: 0 })
    expect(wrapper.emitted('update:visible')).toBeFalsy()
  })

  it('can be minimized and expanded', async () => {
    const wrapper = createWrapper({ minimizable: true, title: 'Min test' })
    const minBtn = wrapper.find('.minimize-button')
    await minBtn.trigger('click')

    // The dialog should be hidden via v-show
    const root = wrapper.find('.dialog-root')
    expect(root.attributes('style')).toContain('display: none')

    // The FAB should appear
    const fab = wrapper.find('.dialog-minimized-fab')
    expect(fab.exists()).toBe(true)

    // Expand again
    await fab.trigger('click')
    expect(root.attributes('style') || '').not.toContain('display: none')
    expect(wrapper.find('.dialog-minimized-fab').exists()).toBe(false)
  })

  it('closes on escape key if not persistent', async () => {
    const wrapper = createWrapper({ persistent: false })

    const event = new KeyboardEvent('keydown', { key: 'Escape' })
    document.dispatchEvent(event)

    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false])
  })

  it('does not close on escape key if persistent', async () => {
    const wrapper = createWrapper({ persistent: true })

    const event = new KeyboardEvent('keydown', { key: 'Escape' })
    document.dispatchEvent(event)

    expect(wrapper.emitted('update:visible')).toBeFalsy()
  })

  it('does not close when clicking overlay but outside its actual bounds', async () => {
    const wrapper = createWrapper({ persistent: false })
    const overlay = wrapper.find('.dialog-overlay')
    // Provide offset greater than target size
    Object.defineProperty(overlay.element, 'clientWidth', { value: 100 })
    Object.defineProperty(overlay.element, 'clientHeight', { value: 100 })
    await overlay.trigger('mousedown', { offsetX: 150, offsetY: 150 })
    expect(wrapper.emitted('update:visible')).toBeFalsy()
  })

  it('reacts to keyTrigger to unminimize', async () => {
    const wrapper = createWrapper({ minimizable: true, keyTrigger: 1 })
    wrapper.vm.isMinimized = true
    await wrapper.setProps({ keyTrigger: 2 })
    expect(wrapper.vm.isMinimized).toBe(false)
  })

  it('unmounts and cleans up properly', () => {
    const previousOverflow = document.body.style.overflow
    const wrapper = createWrapper()
    const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener')

    expect(document.body.style.overflow).toBe('hidden')
    wrapper.unmount()

    expect(removeEventListenerSpy).toHaveBeenCalledWith('keydown', expect.any(Function))
    expect(document.body.style.overflow).toBe(previousOverflow)
    removeEventListenerSpy.mockRestore()
  })

  it('handles watch when window is undefined', async () => {
    const wrapper = createWrapper()
    const originalWindow = global.window
    delete global.window

    // Trigger the watch
    await wrapper.setProps({ floating: true })

    // It should not throw and just return
    global.window = originalWindow
  })

  it('sets default --z-modal style to 1200', () => {
    const wrapper = createWrapper()
    const dialogRoot = wrapper.find('.dialog-root')
    expect(dialogRoot.attributes('style')).toContain('--z-modal: 1200')
  })

  it('sets custom --z-modal style from zIndex prop', () => {
    const wrapper = createWrapper({ zIndex: 1500 })
    const dialogRoot = wrapper.find('.dialog-root')
    expect(dialogRoot.attributes('style')).toContain('--z-modal: 1500')
  })

  it('inherits and increments parent dialog z-index', () => {
    const wrapper = createWrapper({}, {}, {
      provide: {
        'kit-dialog-z-index': ref(1500),
      },
    })
    const dialogRoot = wrapper.find('.dialog-root')
    expect(dialogRoot.attributes('style')).toContain('--z-modal: 1600')
  })
})
