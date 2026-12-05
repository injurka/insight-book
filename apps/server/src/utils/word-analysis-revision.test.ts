import { expect, it } from 'bun:test'
import { compressData } from './compression'
import { readWordAnalysisRevision } from './word-analysis-revision'

it('keeps the revision stable for equivalent JSON and changes it when the translation changes', () => {
  const original = readWordAnalysisRevision(compressData('{"translation":"последний","transcription":"zuìhòu"}'))
  const reordered = readWordAnalysisRevision(compressData('{ "transcription": "zuìhòu", "translation": "последний" }'))
  const changed = readWordAnalysisRevision(compressData('{"translation":"наконец","transcription":"zuìhòu"}'))

  expect(original).toMatchObject({
    analysis: { translation: 'последний', transcription: 'zuìhòu' },
    revision: expect.stringMatching(/^[a-f\d]{64}$/),
  })
  expect(reordered).toEqual(original)
  expect(changed?.analysis.translation).toBe('наконец')
  expect(changed?.revision).not.toBe(original?.revision)
})

it.each([
  ['missing data', null],
  ['invalid compression', Buffer.from('not a Zstandard frame')],
  ['invalid JSON', compressData('{')],
  ['legacy analysis', compressData('{"translation":"последний","grammarRules":["legacy rule"]}')],
  ['wrong schema', compressData('{"translation":42}')],
  ['blank translation', compressData('{"translation":" "}')],
] as const)('returns null for %s', (_description, payload) => {
  expect(readWordAnalysisRevision(payload)).toBeNull()
})
