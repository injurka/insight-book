import { describe, expect, it } from 'vitest'
import { AssetAnalyzer } from './utils'

describe('service worker AssetAnalyzer', () => {
  it('recognizes Vite base64url hyphenated hashed JS and CSS chunks as hashed', () => {
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/assets/index-BgLjZE9v.js')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/assets/book-reader-view-Bkz2je_b.js')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/assets/zh--0LwpTk9.js')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/assets/dictionary-BIjlbHKH.css')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/assets/logo-6AhRVFvT.webp')).toBe('hashed')
  })

  it('recognizes legacy dot-hex hashed assets and query versioned assets as hashed', () => {
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/app.a1b2c3d4.js')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/styles.deadbeef.css')).toBe('hashed')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/bundle.js?v=1234abcd')).toBe('hashed')
  })

  it('classifies unhashed vendor assets and regular runtime configs accurately', () => {
    expect(AssetAnalyzer.getAssetType('https://cdn.example.com/fonts/font.css')).toBe('vendor')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/configs/app-config.js')).toBe('regular')
    expect(AssetAnalyzer.getAssetType('https://insight-book.ru/fonts/fonts.css')).toBe('regular')
  })
})
