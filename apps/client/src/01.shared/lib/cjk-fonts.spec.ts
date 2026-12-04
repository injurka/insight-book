// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { hasCjkCharacters, initCjkFontsLoader, resolveCjkCssUrl } from './cjk-fonts'

describe('cjk-fonts', () => {
  afterEach(() => {
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  describe('hasCjkCharacters', () => {
    it('detects Hanzi, Hiragana, Katakana, and CJK punctuation', () => {
      expect(hasCjkCharacters('你好世界')).toBe(true)
      expect(hasCjkCharacters('こんにちは')).toBe(true)
      expect(hasCjkCharacters('カタカナ')).toBe(true)
      expect(hasCjkCharacters('「引用」')).toBe(true)
    })

    it('does not falsely trigger on Latin, Cyrillic, or emoji surrogate pairs', () => {
      expect(hasCjkCharacters('Hello world')).toBe(false)
      expect(hasCjkCharacters('Привет мир')).toBe(false)
      expect(hasCjkCharacters('🚀🎉🔥📚✨')).toBe(false)
      expect(hasCjkCharacters('')).toBe(false)
      expect(hasCjkCharacters(null)).toBe(false)
    })
  })

  describe('resolveCjkCssUrl', () => {
    it('resolves against origin root even on nested SPA routes like /book/123', () => {
      window.history.pushState({}, '', '/book/123')
      const url = resolveCjkCssUrl('regular')

      expect(url).toBe(`${window.location.origin}/fonts/split-v2/regular/result-cjk.css`)
      expect(url).not.toContain('/book/fonts/')
    })

    it('resolves relative to explicit baseUrl when provided', () => {
      expect(resolveCjkCssUrl('semibold', 'https://cdn.example.com/app')).toBe('https://cdn.example.com/app/fonts/split-v2/semibold/result-cjk.css')
    })
  })

  describe('initCjkFontsLoader', () => {
    it('loads stylesheets immediately when body already contains CJK text', () => {
      document.body.innerHTML = '<p>中文文本</p>'
      const controller = initCjkFontsLoader(document)

      expect(controller.isLoaded()).toBe(true)
      const links = [...document.head.querySelectorAll('link[rel="stylesheet"]')]
      expect(links).toHaveLength(3)
      controller.disconnect()
    })

    it('does not load for emoji-only DOM and disconnects cleanly once CJK appears', async () => {
      document.body.innerHTML = '<p>Hello 🚀</p>'
      const controller = initCjkFontsLoader(document)

      expect(controller.isLoaded()).toBe(false)
      expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0)

      const node = document.createElement('span')
      node.textContent = '漢字'
      document.body.appendChild(node)

      await new Promise(resolve => setTimeout(resolve, 0))

      expect(controller.isLoaded()).toBe(true)
      expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(3)
      controller.disconnect()
    })
  })
})
