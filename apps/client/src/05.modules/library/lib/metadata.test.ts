import { expect, it } from 'vitest'
import { existingVolume, matchMetadata } from './metadata'

const entry = {
  id: 1,
  title: 'One',
  series: 'Test Series',
  seriesNumber: 2,
  collection: 'Favorites',
  author: 'A',
}

it('reuses the existing series and collection, without inventing a volume', () => {
  expect(matchMetadata({ id: 2 }, { series: 'test-series' }, [entry])).toEqual({ series: entry.series, collection: entry.collection })
  expect(existingVolume({ ...entry, id: 2 }, [entry])).toEqual(entry)
  expect(existingVolume(entry, [entry])).toBeUndefined()
})

it('avoids conflicting authors and ambiguous or already filled collections', () => {
  const suggestion = { series: entry.series }
  expect(matchMetadata({ author: 'B' }, suggestion, [entry])).toEqual(suggestion)
  expect(matchMetadata({ collection: 'Other' }, suggestion, [entry])).toEqual(suggestion)
  expect(matchMetadata({}, suggestion, [entry, { ...entry, id: 3, collection: 'Other' }])).toEqual(suggestion)
})
