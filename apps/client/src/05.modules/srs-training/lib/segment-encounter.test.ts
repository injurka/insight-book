import { describe, expect, it } from 'vitest'
import { segmentEncounter } from './segment-encounter'

describe('segmentEncounter', () => {
  it('highlights the reviewed Chinese word even inside a longer segment', () => {
    const quote = '我原本就不算胖，但干了几个月后，也掉了十几斤。掉了。'
    const segments = segmentEncounter(quote, '掉', 'zh')

    expect(segments.filter(segment => segment.isMatch)).toEqual([
      { text: '掉', isWordLike: true, isMatch: true },
      { text: '掉', isWordLike: true, isMatch: true },
    ])
    expect(segments.map(segment => segment.text).join('')).toBe(quote)
  })

  it('matches full words case-insensitively without marking substrings', () => {
    const segments = segmentEncounter('A CAT, a catapult, and a cat. <tag>', 'cat', 'en')

    expect(segments.filter(segment => segment.isMatch).map(segment => segment.text)).toEqual(['CAT', 'cat'])
    expect(segments.map(segment => segment.text).join('')).toBe('A CAT, a catapult, and a cat. <tag>')
  })

  it('matches a reviewed phrase literally and preserves punctuation and spacing', () => {
    const segments = segmentEncounter('Она сказала: по-настоящему.\n', 'по-настоящему', 'ru')

    expect(segments.filter(segment => segment.isMatch).map(segment => segment.text)).toEqual(['по-настоящему'])
    expect(segments.map(segment => segment.text).join('')).toBe('Она сказала: по-настоящему.\n')
  })
})
