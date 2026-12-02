// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import KitSafeHtml from './kit-safe-html.vue'

describe('kitSafeHtml', () => {
  it('renders allowed formatting tags cleanly', () => {
    const wrapper = mount(KitSafeHtml, {
      props: {
        html: '<strong>Hello</strong> <em>world</em><br>line 2',
        tag: 'span',
      },
    })

    expect(wrapper.element.tagName).toBe('SPAN')
    expect(wrapper.html()).toContain('<strong>Hello</strong>')
    expect(wrapper.html()).toContain('<em>world</em>')
  })

  it('strips XSS payloads (script, onerror, javascript: href, iframe, svg onload)', () => {
    const payload = [
      '<script>window.__xss=1</script>',
      '<img src="x" onerror="window.__xss=2">',
      '<svg onload="window.__xss=3"></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<a href="javascript:alert(1)" onclick="alert(2)">click</a>',
      '<b>safe</b>',
    ].join('')

    const wrapper = mount(KitSafeHtml, {
      props: { html: payload },
    })

    const html = wrapper.html()
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('onclick')
    expect(html).toContain('<b>safe</b>')
  })

  it('enforces rel="noopener noreferrer" on target="_blank" links', () => {
    const wrapper = mount(KitSafeHtml, {
      props: {
        html: '<a href="https://example.com" target="_blank">link</a>',
      },
    })

    const link = wrapper.find('a')
    expect(link.attributes('href')).toBe('https://example.com')
    expect(link.attributes('rel')).toContain('noopener')
    expect(link.attributes('rel')).toContain('noreferrer')
  })

  it('preserves manga token attributes in manga mode while stripping dangerous markup', () => {
    const wrapper = mount(KitSafeHtml, {
      props: {
        mode: 'manga',
        html: '<span class="sentence" data-sent-id="1" data-raw-sent="hi" onclick="evil()"><img src=x onerror=alert(1)>hi</span>',
      },
    })

    const span = wrapper.find('.sentence')
    expect(span.exists()).toBe(true)
    expect(span.attributes('data-sent-id')).toBe('1')
    expect(span.attributes('onclick')).toBeUndefined()
    expect(wrapper.html()).not.toContain('<img')
  })
})
