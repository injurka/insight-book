import { expect, it } from 'vitest'
import { csvRequest, parseCsv } from './csv-import'

it('uses one parser for header, quoted comma, escaped quote, blank field, line break and remapped columns', () => {
  const rows = parseCsv('\uFEFFtranslation,word,phonetics,tags\r\n"чай, ""чёрный""",茶,,"first\nsecond"\r\n')
  expect(rows).toHaveLength(2)
  const data = csvRequest(rows.slice(1), ['translation', 'word', 'transcription', 'tags'], { language: 'zh' })
  expect(data.rows[0][data.mapping.word]).toBe('茶')
  expect(data.rows[0]).toEqual({ 0: 'чай, "чёрный"', 1: '茶', 2: '', 3: 'first\nsecond' })
  expect(data.deckId).toBeUndefined()
})

it('preserves TSV columns and rejects invalid imports', () => {
  const rows = parseCsv('tea\t\tчай, напиток\r\n')
  expect(rows).toEqual([['tea', '', 'чай, напиток']])
  expect(() => csvRequest(rows, ['', 'word', 'translation'], { language: 'en' })).toThrow()
  expect(() => parseCsv('tea,"bad')).toThrow()
})
