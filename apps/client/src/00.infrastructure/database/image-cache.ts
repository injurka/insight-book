import { getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { offlineDb } from './offline-db'
import { buildMediaCachePath, getMediaCache, safeCacheMatch, safeCachePut } from './offline-media'
import { deleteTracked, putTracked } from './offline-quota'

export const imageCache = {
  async discardCover(scope: string, bookId: number) {
    await deleteTracked(offlineDb.mediaBlobs, [scope, 'cover', bookId, 'cover'], scope)
    const cache = await getMediaCache()
    await cache?.delete(buildMediaCachePath(
      scope,
      'cover',
      bookId,
      'cover',
    ))
  },

  async discardImage(bookId: number, pageNum: number) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = String(pageNum)
    await deleteTracked(offlineDb.mediaBlobs, [scope, 'image', bookId, key], scope)
    const cache = await getMediaCache()
    await cache?.delete(buildMediaCachePath(
      scope,
      'image',
      bookId,
      key,
    ))
  },

  async saveImage(bookId: number, pageNum: number, blob: Blob) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = String(pageNum)
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'image',
        bookId,
        key,
      ), new Response(blob, {
        headers: {
          'Content-Type': blob.type,
          'Content-Length': blob.size.toString(),
        },
      }))
    }

    const data = storedInCacheApi ? undefined : await blob.arrayBuffer()

    await runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'image',
        bookId,
        key,
        data,
        mimeType: blob.type || 'image/webp',
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getImage(bookId: number, pageNum: number): Promise<Blob | null> {
    const scope = getCacheScope()

    if (!scope)
      return null

    const key = String(pageNum)
    const cache = await getMediaCache()

    if (cache) {
      const res = await safeCacheMatch(cache, buildMediaCachePath(
        scope,
        'image',
        bookId,
        key,
      ))

      if (res) {
        void offlineDb.mediaBlobs.update([scope, 'image', bookId, key], { accessedAt: Date.now() }).catch(() => {})

        return res.blob()
      }
    }

    const row = await safeRead(() => offlineDb.mediaBlobs.get([scope, 'image', bookId, key]), () => deleteTracked(offlineDb.mediaBlobs, [scope, 'image', bookId, key], scope))

    if (!row?.data)
      return null

    void offlineDb.mediaBlobs.update([scope, 'image', bookId, key], { accessedAt: Date.now() }).catch(() => {})

    return new Blob([row.data], { type: row.mimeType || 'image/webp' })
  },

  async saveCover(bookId: number, blob: Blob) {
    const scope = getCacheScope()

    if (!scope)
      return

    const key = 'cover'
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'cover',
        bookId,
        key,
      ), new Response(blob, {
        headers: {
          'Content-Type': blob.type,
          'Content-Length': blob.size.toString(),
        },
      }))
    }

    const data = storedInCacheApi ? undefined : await blob.arrayBuffer()

    await runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'cover',
        bookId,
        key,
        data,
        mimeType: blob.type || 'image/webp',
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getCover(bookId: number): Promise<Blob | null> {
    return (await imageCache.getCovers([bookId])).get(bookId) ?? null
  },

  async getCovers(bookIds: number[]): Promise<Map<number, Blob>> {
    const scope = getCacheScope()
    const result = new Map<number, Blob>()

    if (!scope || !bookIds.length)
      return result

    const cache = await getMediaCache()
    const keys = bookIds.map((id): [string, 'cover', number, string] => [scope, 'cover', id, 'cover'])
    const rows = await offlineDb.mediaBlobs.bulkGet(keys)
    const now = Date.now()

    for (let offset = 0; offset < rows.length; offset += 8) {
      await Promise.all(rows.slice(offset, offset + 8).map(async (row) => {
        if (!row)
          return

        if (row.data) {
          result.set(row.bookId, new Blob([row.data], { type: row.mimeType || 'image/webp' }))
        }
        else if (cache && row.storedInCacheApi) {
          const response = await safeCacheMatch(cache, buildMediaCachePath(
            scope,
            'cover',
            row.bookId,
            row.key,
          ))

          if (response)
            result.set(row.bookId, await response.blob())
        }
      }))
    }

    if (getCacheScope() !== scope)
      return new Map()

    if (result.size) {
      const hits = keys.filter(([, , id]) => result.has(id))
      void offlineDb.mediaBlobs.where(':id').anyOf(hits).modify({ accessedAt: now }).catch(() => {})
    }

    return result
  },
}
