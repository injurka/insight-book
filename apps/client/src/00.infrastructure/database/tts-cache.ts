import type { TtsCacheMetadata } from '~/01.shared/types/schemas/tts.schema'
import { isReusableLocalTtsKey, ttsBase64ToBlob, unknownTtsMetadata } from '~/01.shared/lib/tts-cache'
import { getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { extractTtsBookId, offlineDb } from './offline-db'
import { buildMediaCachePath, buildTtsCacheHeaders, findMediaTts, getMediaCache, safeCachePut } from './offline-media'
import { putTracked } from './offline-quota'

async function findIndexedTts(scope: string, hashKey: string): Promise<{ blob: Blob, metadata: TtsCacheMetadata } | null> {
  const bookId = extractTtsBookId(hashKey)
  let record = await safeRead(() => offlineDb.mediaBlobs.get([scope, 'tts', bookId, hashKey]))

  if (!record) {
    const candidates = await offlineDb.mediaBlobs.where('[scope+kind]').equals([scope, 'tts']).toArray().catch(() => [])
    record = candidates.find(item => isReusableLocalTtsKey(item.key, hashKey)) ?? null
  }

  if (!record)
    return null

  const now = Date.now()
  void offlineDb.mediaBlobs.update([record.scope, 'tts', record.bookId, record.key], { accessedAt: now }).catch(() => {})

  if (record.data)
    return { blob: new Blob([record.data], { type: record.mimeType || 'audio/mpeg' }), metadata: record.metadata || unknownTtsMetadata() }

  if (record.audioBase64)
    return { blob: ttsBase64ToBlob(record.audioBase64), metadata: record.metadata || unknownTtsMetadata() }

  return null
}

async function findLocalTts(hashKey: string): Promise<{ blob: Blob, metadata: TtsCacheMetadata } | null> {
  const scope = getCacheScope()

  if (!scope)
    return null

  const cache = await getMediaCache()

  if (cache) {
    const fromCache = await findMediaTts(cache, scope, hashKey)

    if (fromCache)
      return fromCache
  }

  return findIndexedTts(scope, hashKey)
}

export const ttsCache = {
  async saveTts(hashKey: string, audioBase64: string, metadata?: TtsCacheMetadata) {
    const scope = getCacheScope()

    if (!scope)
      return false

    const blob = ttsBase64ToBlob(audioBase64)
    const bookId = extractTtsBookId(hashKey)
    const now = Date.now()
    const cache = await getMediaCache()
    let storedInCacheApi = false

    if (cache) {
      storedInCacheApi = await safeCachePut(cache, buildMediaCachePath(
        scope,
        'tts',
        bookId,
        hashKey,
      ), new Response(blob, { headers: buildTtsCacheHeaders(blob, metadata) }))
    }

    return runWithQuotaRecovery(
      scope,
      blob.size,
      () => putTracked(offlineDb.mediaBlobs, {
        scope,
        kind: 'tts',
        bookId,
        key: hashKey,
        audioBase64: storedInCacheApi ? undefined : audioBase64,
        metadata: metadata || unknownTtsMetadata(),
        storedInCacheApi,
        sizeBytes: blob.size,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )
  },

  async getTtsBlob(hashKey: string): Promise<Blob | null> {
    return (await findLocalTts(hashKey))?.blob || null
  },

  async getTtsMetadata(hashKey: string): Promise<TtsCacheMetadata | null> {
    return (await findLocalTts(hashKey))?.metadata || null
  },
}
