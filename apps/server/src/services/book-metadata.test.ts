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
