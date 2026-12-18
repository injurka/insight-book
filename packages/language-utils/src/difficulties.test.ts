import { describe, expect, it } from 'bun:test'
import { formatDifficultyLabel } from './difficulties'

describe('formatDifficultyLabel', () => {
  it('formats HSK 6 as HSK 6+ with or without language', () => {
    expect(formatDifficultyLabel('HSK 6', 'zh')).toBe('HSK 6+')
    expect(formatDifficultyLabel('HSK 6')).toBe('HSK 6+')
    expect(formatDifficultyLabel('HSK 6+', 'zh')).toBe('HSK 6+')
    expect(formatDifficultyLabel('HSK 5', 'zh')).toBe('HSK 5')
  })

  it('formats Japanese and CEFR levels', () => {
    expect(formatDifficultyLabel('N5', 'ja')).toBe('JLPT N5')
    expect(formatDifficultyLabel('JLPT N1', 'ja')).toBe('JLPT N1')
    expect(formatDifficultyLabel('B2', 'en')).toBe('B2')
  })

  it('handles empty and custom values gracefully', () => {
    expect(formatDifficultyLabel('')).toBe('')
    expect(formatDifficultyLabel(null)).toBe('')
    expect(formatDifficultyLabel(undefined)).toBe('')
    expect(formatDifficultyLabel('Custom')).toBe('Custom')
  })
})
