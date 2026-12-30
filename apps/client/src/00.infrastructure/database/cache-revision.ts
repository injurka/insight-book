import { getCacheScope } from './cache-context'
import { offlineDb } from './offline-db'

type Domain = 'dictionary' | 'highlights'

async function readRevision(scope: string, domain: Domain) {
  return (await offlineDb.cacheRevisions.get([scope, domain]))?.revision ?? 0
}

/** Advance inside the transaction that applies the acknowledged change, including in other tabs. */
export async function advanceCacheRevision(scope: string, domain: Domain) {
  const revision = await readRevision(scope, domain)

  await offlineDb.cacheRevisions.put({ scope, domain, revision: revision + 1 })
}

/** Capture before issuing the GET. Network waits must never hold a Dexie transaction. */
export function captureCacheRead(domain: Domain) {
  const scope = getCacheScope()
  const initial = scope ? readRevision(scope, domain).catch(() => null) : null

  return async (guard: () => void, save: () => Promise<void>): Promise<boolean> => {
    const revision = await initial
    guard()

    if (!scope) {
      await save().catch(() => {})

      return true
    }

    // When IndexedDB is unavailable, the network result still works. Skip unsafe cache writes.
    if (revision === null)
      return true

    const current = async () => await readRevision(scope, domain) === revision

    const tables = domain === 'dictionary'
      ? [offlineDb.dictionaryWords, offlineDb.dictionaryPages, offlineDb.dictionarySnapshots, offlineDb.decks]
      : [offlineDb.bookHighlights]

    return offlineDb.transaction('rw', [...tables, offlineDb.cacheRevisions, offlineDb.outboxMutations], async () => {
      if (!await current())
        return false

      guard()
      await save()

      return true
    }).catch(() => current().catch(() => true))
  }
}
