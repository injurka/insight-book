import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import KitImage from './kit-image.vue'

vi.mock('~/01.shared/lib/env', async importOriginal => ({
  ...(await importOriginal<typeof import('~/01.shared/lib/env')>()),
  API_URL: 'https://mock-api.com',
  CDN_URL: 'https://mock-cdn.com',
}))

describe('kit-image', () => {
  enableAutoUnmount(afterEach)

  it('renders fallback icon when src is not provided', () => {
    const wrapper = mount(KitImage)

    expect(wrapper.find('.fallback').exists()).toBe(true)
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('renders loader when src is provided but not loaded yet', () => {
    const wrapper = mount(KitImage, {
      props: {
        src: 'https://example.com/image.jpg',
      },
    })

    expect(wrapper.find('.placeholder').exists()).toBe(true)
    expect(wrapper.find('img').exists()).toBe(true)
    expect(wrapper.find('img').classes()).not.toContain('is-loaded')
  })

  it('handles absolute urls correctly', () => {
    const wrapper = mount(KitImage, {
      props: { src: 'https://example.com/image.jpg' },
    })

    expect(wrapper.find('img').attributes('src')).toBe('https://example.com/image.jpg')
  })

  it('routes relative media urls through the configured CDN', () => {
    const wrapper = mount(KitImage, {
      props: { src: '/images/test.jpg' },
    })

    expect(wrapper.find('img').attributes('src')).toBe('https://mock-cdn.com/images/test.jpg')
  })

  it('handles base64 data urls correctly', () => {
    const wrapper = mount(KitImage, {
      props: { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
    })

    expect(wrapper.find('img').attributes('src')).toContain('data:image/png;base64')
  })

  it('handles load event', async () => {
    const wrapper = mount(KitImage, {
      props: { src: '/test.jpg' },
    })

    await wrapper.find('img').trigger('load')

    expect(wrapper.find('img').classes()).toContain('is-loaded')
    expect(wrapper.find('.placeholder').exists()).toBe(false)
  })

  it('handles error event', async () => {
    const wrapper = mount(KitImage, {
      props: { src: '/test.jpg' },
    })

    await wrapper.find('img').trigger('error')

    expect(wrapper.find('.fallback').exists()).toBe(true)
    expect(wrapper.find('.placeholder').exists()).toBe(false)
  })

  it('retries a failed CDN cover once through the API and resets for the next cover', async () => {
    const wrapper = mount(KitImage, {
      props: { src: '/api/uploads/covers/first.jpg' },
    })
    const img = wrapper.get('img')
    expect(img.attributes('src')).toBe('https://mock-cdn.com/covers/first.jpg')

    await img.trigger('error')
    expect(img.attributes('src')).toBe('https://mock-api.com/api/uploads/covers/first.jpg')
    expect(wrapper.find('.placeholder').exists()).toBe(true)

    await img.trigger('load')
    expect(img.classes()).toContain('is-loaded')

    await wrapper.setProps({ src: '/api/uploads/covers/second.jpg' })
    expect(img.attributes('src')).toBe('https://mock-cdn.com/covers/second.jpg')
    await img.trigger('error')
    await img.trigger('error')
    expect(img.attributes('src')).toBe('https://mock-api.com/api/uploads/covers/second.jpg')
    expect(wrapper.find('.fallback').exists()).toBe(true)
  })

  it('resets state when src changes', async () => {
    const wrapper = mount(KitImage, {
      props: { src: '/first.jpg' },
    })

    await wrapper.find('img').trigger('load')
    expect(wrapper.find('img').classes()).toContain('is-loaded')

    await wrapper.setProps({ src: '/second.jpg' })

    expect(wrapper.find('img').classes()).not.toContain('is-loaded')
    expect(wrapper.find('.placeholder').exists()).toBe(true)
  })

  it('passes props to img correctly', () => {
    const wrapper = mount(KitImage, {
      props: {
        src: '/test.jpg',
        alt: 'Test Alt',
        lazy: false,
        objectFit: 'contain',
      },
    })

    const img = wrapper.find('img')
    expect(img.attributes('alt')).toBe('Test Alt')
    expect(img.attributes('loading')).toBe('eager')
    expect(img.attributes('style')).toContain('object-fit: contain')
  })

  it('renders custom loader and error slots', async () => {
    const wrapper = mount(KitImage, {
      props: { src: '/test.jpg' },
      slots: {
        loader: '<div class="custom-loader">Loading...</div>',
        error: '<div class="custom-error">Error!</div>',
      },
    })

    expect(wrapper.find('.custom-loader').exists()).toBe(true)

    await wrapper.find('img').trigger('error')

    expect(wrapper.find('.custom-error').exists()).toBe(true)
  })
})
