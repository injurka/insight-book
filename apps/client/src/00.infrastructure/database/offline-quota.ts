import type { Table } from 'dexie'
import Dexie from 'dexie'
import { offlineDb as db } from './offline-db'

export const trackedStores = ['bookPages', 'bookPageDicts', 'analyses', 'mediaBlobs'] as const
export type TrackedStore = typeof trackedStores[number]

interface Sized {
  scope: string
  sizeBytes: number
}

/**
 * The first access after upgrading also repairs a missing counter. All writers
 * share the cacheUsage object store, so IndexedDB serializes changes across tabs.
 */
export async function getTrackedScopeBytes(scope: string, repair = false) {
  const saved = await db.cacheUsage.get(scope)

  if (saved && !repair)
    return saved.sizeBytes

  return db.transaction('rw', [...trackedStores, 'cacheUsage'], async () => {
    const current = await db.cacheUsage.get(scope)

    if (current && !repair)
      return current.sizeBytes

    let sizeBytes = 0

    for (const name of trackedStores) {
      await db.table<Sized>(name).where('scope').equals(scope).each((row) => {
        sizeBytes += row.sizeBytes
      })
    }

    await db.cacheUsage.put({ scope, sizeBytes })

    return sizeBytes
  })
}

/** Called in the same transaction as the corresponding mutation. */
export async function adjustUsage(scope: string, delta: number) {
  if (!delta)
    return

  const updated = await db.cacheUsage.where('scope').equals(scope).modify((row) => {
    row.sizeBytes = Math.max(0, row.sizeBytes + delta)
  })

  if (!updated)
    throw new Error('Cache counter missing')
}

export async function putTracked<T extends Sized, K>(table: Table<T, K>, data: T | T[], page?: { bookId: number, language: string }) {
  const rows = Array.isArray(data) ? data : [data]

  if (!rows.length)
    return

  const scope = rows[0].scope
  const keys = rows.map(row => Dexie.getByKeyPath(row, table.schema.primKey.keyPath!) as K)
  await getTrackedScopeBytes(scope)

  return db.transaction('rw', page ? [table, db.cacheUsage, db.books] : [table, db.cacheUsage], async () => {
    if (page) {
      const current = await db.books.get([scope, page.bookId])

      if (current?.info.language && current.info.language !== page.language)
        return false
    }

    const previous = await table.bulkGet(keys)
    const delta = rows.reduce((total, row, i) => total + row.sizeBytes - (previous[i]?.sizeBytes ?? 0), 0)

    if (Array.isArray(data))
      await table.bulkPut(rows)
    else
      await table.put(data)

    await adjustUsage(scope, delta)

    return true
  })
}

export async function deleteTracked<T extends Sized, K>(table: Table<T, K>, key: NoInfer<K>, scope: string) {
  await getTrackedScopeBytes(scope)

  return db.transaction(
    'rw',
    table,
    db.cacheUsage,
    async () => {
      const row = await table.get(key)

      if (!row)
        return

      await table.delete(key)
      await adjustUsage(scope, -row.sizeBytes)
    },
  )
}
