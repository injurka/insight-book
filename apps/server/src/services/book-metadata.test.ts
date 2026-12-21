import { expect, it } from 'bun:test'
import { parseMetadata } from './book-metadata'

it('accepts explicit volume labels but rejects chapter numbers, ranges and unsupported guesses', () => {
  for (const volumeEvidence of ['Том 2', 'Vol. 2', '第２巻', '2卷'])
    expect(parseMetadata(JSON.stringify({ seriesNumber: 2, volumeEvidence }), true).seriesNumber).toBe(2)

  for (const volumeEvidence of ['第2話', '第2章', 'Главы 2–16', 'Vol. 2–3', 'Том 3', undefined])
    expect(parseMetadata(JSON.stringify({ seriesNumber: 2, volumeEvidence }), true).seriesNumber).toBeUndefined()
})

it('only returns allowed metadata and restricts direction to illustrated samples', () => {
  const raw = JSON.stringify({
    title: ' Sample ',
    author: null,
    textDirection: 'v_rtl',
    isPublic: true,
    collection: 'Private',
    userId: 1,
  })
  expect(parseMetadata(raw, true)).toEqual({ title: 'Sample', textDirection: 'v_rtl' })
  expect(parseMetadata(raw, false)).toEqual({ title: 'Sample' })
})

it('separates a Japanese original cover from a Chinese translation and vertical dialogue', () => {
  const title = '前略，我开始在山里生活了'
  const original = '前略、山暮らしを始めました。'
  const edition = { title, language: 'ja', chapters: ['第01话', '第2话'], hasCover: true }
  const raw = JSON.stringify({
    title: original,
    author: '濱田みふみ',
    language: 'ja',
    textDirection: 'rtl',
    dialogueLayout: 'vertical',
    volumeEvidence: '１',
    volumeSource: 'cover',
    seriesNumber: '1',
  })
  expect(parseMetadata(raw, true, edition)).toEqual({
    author: '濱田みふみ',
    language: 'zh',
    textDirection: 'v_rtl',
    series: title,
    seriesNumber: 1,
  })
  expect(parseMetadata(raw, true, { ...edition, hasCover: false }).seriesNumber).toBeUndefined()
  expect(parseMetadata(raw, true, { ...edition, chapters: ['第1話'] }).language).toBe('ja')
})
