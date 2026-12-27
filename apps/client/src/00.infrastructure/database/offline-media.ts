import type { TtsCacheMetadata } from '~/01.shared/types/schemas/tts.schema'
import { decodeTtsMetadata, isReusableLocalTtsKey, unknownTtsMetadata } from '~/01.shared/lib/tts-cache'
import { extractTtsBookId } from './offline-db'

export const MEDIA_CACHE_NAME = 'insight-book-offline-media'

export interface MediaCacheStatTarget {
  sizeBytes: number
  imagesCount: number
  ttsCount: number
}

export function isCacheLostError(err: unknown): boolean {
  if (!err || typeof err !== 'object')
    return false

  const errorName = 'name' in err && typeof err.name === 'string' ? err.name : ''
  const errorMessage = 'message' in err && typeof err.message === 'string' ? err.message.toLowerCase() : ''

  return errorName === 'NotReadableError'
    || errorMessage.includes('data lost')
    || errorMessage.includes('missing file')
}

export async function getMediaCache(): Promise<Cache | null> {
  if (typeof window !== 'undefined' && 'caches' in window && window.caches) {
    try {
      return await caches.open(MEDIA_CACHE_NAME)
    }
    catch (e) {
      console.warn('[OfflineService] Failed to open MediaCache:', e)

      return null
    }
  }

  return null
}

export async function safeCacheMatch(cache: Cache, req: RequestInfo | URL): Promise<Response | null> {
  try {
    return (await cache.match(req)) ?? null
  }
  catch (err) {
    if (isCacheLostError(err)) {
      try {
        await cache.delete(req)
        console.warn(`[OfflineService] Удалена битая запись кэша: ${String(req)}`)
      }
      catch (deleteErr) {
        console.warn('[OfflineService] Не удалось удалить битую запись кэша:', deleteErr)
      }
    }
    else {
      console.warn('[OfflineService] cache.match failed:', err)
    }

    return null
  }
}

export async function safeCachePut(cache: Cache, req: RequestInfo | URL, response: Response): Promise<boolean> {
  const retryResponse = response.clone()

  try {
    await cache.put(req, response)

    return true
  }
  catch (err) {
    if (isCacheLostError(err)) {
      await cache.delete(req).catch(() => {})

      try {
        await cache.put(req, retryResponse)

        return true
      }
      catch (retryErr) {
        console.warn('[OfflineService] cache.put failed after cleanup:', retryErr)

        return false
      }
    }

    console.warn('[OfflineService] cache.put failed:', err)

    return false
  }
}

export async function deleteWholeMediaCache(): Promise<void> {
  try {
    if (typeof caches !== 'undefined')
      await caches.delete(MEDIA_CACHE_NAME)
  }
  catch (deleteErr) {
    console.warn('[OfflineService] Не удалось удалить медиа-кэш:', deleteErr)
  }
}

export function buildMediaCachePath(
  scope: string,
  kind: 'image' | 'cover' | 'tts',
  bookId: number,
  key: string,
): string {
  if (kind === 'image')
    return `/offline/${scope}/image/${bookId}/${key}`

  if (kind === 'cover')
    return `/offline/${scope}/cover/${bookId}`

  return `/offline/${scope}/tts/${key}`
}

export async function deleteMediaCachePath(path: string): Promise<void> {
  const cache = await getMediaCache()

  if (!cache)
    return

  await cache.delete(path).catch(() => {})
}

export async function findMediaTts(cache: Cache, scope: string, hashKey: string): Promise<{ blob: Blob, metadata: TtsCacheMetadata } | null> {
  const exact = await safeCacheMatch(cache, `/offline/${scope}/tts/${hashKey}`)

  if (exact)
    return { blob: await exact.blob(), metadata: decodeTtsMetadata(exact.headers.get('X-TTS-Cache')) }

  try {
    const prefix = `/offline/${scope}/tts/`

    for (const request of await cache.keys()) {
      const url = new URL(request.url)
      const path = decodeURIComponent(url.pathname + url.search)

      if (path.startsWith(prefix) && isReusableLocalTtsKey(path.slice(prefix.length), hashKey)) {
        const response = await safeCacheMatch(cache, request.url)

        if (response)
          return { blob: await response.blob(), metadata: decodeTtsMetadata(response.headers.get('X-TTS-Cache')) }
      }
    }
  }
  catch { }

  return null
}

function isBookMediaEntry(url: string, bookId: number, scope: string): boolean {
  const pathParts = new URL(url).pathname.split('/')

  if (pathParts[1] !== 'offline' || pathParts[2] !== scope)
    return false

  const type = pathParts[3]

  if (type === 'image' || type === 'cover')
    return Number(pathParts[4]) === bookId

  if (type === 'tts') {
    const hashKey = decodeURIComponent(pathParts.slice(4).join('/'))

    return extractTtsBookId(hashKey) === bookId
  }

  return false
}

export async function clearMediaCacheForBook(bookId: number, scope: string): Promise<void> {
  const cache = await getMediaCache()

  if (!cache)
    return

  try {
    const cacheKeys = await cache.keys()

    for (const req of cacheKeys) {
      if (isBookMediaEntry(req.url, bookId, scope))
        await cache.delete(req)
    }
  }
  catch (err) {
    if (isCacheLostError(err)) {
      await deleteWholeMediaCache()
      console.warn('[OfflineService] Медиа-кэш повреждён, сброшен целиком:', err)
    }
    else {
      console.warn('[OfflineService] Не удалось очистить медиа-кэш:', err)
    }
  }
}

export function buildTtsCacheHeaders(blob: Blob, metadata?: TtsCacheMetadata): HeadersInit {
  return {
    'Content-Type': 'audio/mpeg',
    'Content-Length': blob.size.toString(),
    'X-TTS-Cache': encodeURIComponent(JSON.stringify(metadata || unknownTtsMetadata())),
  }
}
