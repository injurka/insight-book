import { expect, it } from 'bun:test'
import { collectReadingVocabulary } from './reading-vocabulary'

it('indexes visible text with source pages, skipping scripts, style and ruby annotations', async () => {
  const result = await collectReadingVocabulary([
    { pageNum: 1, content: '<p>blue <em>blue</em> sky</p><style>hidden</style><script>hidden</script>' },
    { pageNum: 3, content: '<ruby>blue<rt>hidden</rt></ruby>' },
  ], false, 'en')

  expect(result.covered).toEqual([1, 3])
  expect(result.words.find(row => row.word === 'blue')?.pages).toEqual([[1, 2], [3, 1]])
  expect(result.words.some(row => row.word === 'hidden')).toBe(false)
})

it('only reads existing manga OCR, preserving sparse pages and skipping corrupt data', async () => {
  const result = await collectReadingVocabulary([
    { pageNum: 1, content: null },
    { pageNum: 2, content: '[' },
    { pageNum: 7, content: JSON.stringify([{ text: 'blue blue' }, { image: true }]) },
  ], true, 'en')

  expect(result.covered).toEqual([7])
  expect(result.words).toMatchObject([{ word: 'blue', pages: [[7, 2]] }])
})
