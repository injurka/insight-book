import { describe, expect, it } from 'vitest'
import { builtInPlugins, isBuiltInPluginEnabled } from './built-in-plugins'

const chineseAnalyzer = builtInPlugins.find(plugin => plugin.id === 'chinese-analyzer')!
const russianAnalyzer = builtInPlugins.find(plugin => plugin.id === 'russian-analyzer')!

describe('built-in plugin defaults', () => {
  it.each([
    ['ru', true],
    ['en-US', true],
    ['zh', false],
    ['zh-CN', false],
  ])('uses the interface language %s for the Chinese analyzer', (appLanguage, expected) => {
    expect(isBuiltInPluginEnabled(chineseAnalyzer, {
      appLanguage,
      builtInPluginOverrides: {},
    })).toBe(expected)
  })

  it.each([
    ['zh', true],
    ['zh-CN', true],
    ['en-US', true],
    ['ru', false],
    ['ru-RU', false],
  ])('uses the interface language %s for the Russian analyzer', (appLanguage, expected) => {
    expect(isBuiltInPluginEnabled(russianAnalyzer, {
      appLanguage,
      builtInPluginOverrides: {},
    })).toBe(expected)
  })

  it.each([
    ['ru', false],
    ['zh', true],
    ['en', true],
  ])('honors a manual choice with interface language %s', (appLanguage, enabled) => {
    expect(isBuiltInPluginEnabled(chineseAnalyzer, {
      appLanguage,
      builtInPluginOverrides: { [chineseAnalyzer.id]: enabled },
    })).toBe(enabled)
  })

  it.each([
    ['zh', false],
    ['ru', true],
    ['en', true],
  ])('honors a manual choice for Russian analyzer with interface language %s', (appLanguage, enabled) => {
    expect(isBuiltInPluginEnabled(russianAnalyzer, {
      appLanguage,
      builtInPluginOverrides: { [russianAnalyzer.id]: enabled },
    })).toBe(enabled)
  })
})

describe('optional learning plugins', () => {
  it.each(['ru', 'zh', 'en'])('keeps both disabled until independently selected in %s', (appLanguage) => {
    const today = builtInPlugins.find(plugin => plugin.id === 'today')!
    const insights = builtInPlugins.find(plugin => plugin.id === 'reading-insights')!
    const enabled = (builtInPluginOverrides: Record<string, boolean>) =>
      [today, insights].map(plugin => isBuiltInPluginEnabled(plugin, { appLanguage, builtInPluginOverrides }))

    expect(enabled({})).toEqual([false, false])
    expect(enabled({ today: true })).toEqual([true, false])
    expect(enabled({ 'reading-insights': true })).toEqual([false, true])
    expect(enabled({ 'today': true, 'reading-insights': true })).toEqual([true, true])
  })
})
