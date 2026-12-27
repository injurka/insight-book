import { hasActiveAuthSession } from '~/00.infrastructure/http/auth-session.service'
import { normalizeAppLanguage } from '~/01.shared/lib/app-language'
import { evictLruForScope, isQuotaError } from './offline-eviction'
import { getTrackedScopeBytes } from './offline-quota'

const DEFAULT_MAX_CACHE_BYTES = 150 * 1024 * 1024

export interface OfflineServiceHandlers {
  onQuotaExceeded?: () => void
  getLanguage?: () => string
  maxCacheBytes?: number
}

let offlineHandlers: OfflineServiceHandlers = {}

/**
 * Configures UI callbacks (such as quota-exceeded toast/navigation) and optional
 * cache quota limits from app bootstrap without importing router or UI stores.
 */
export function configureOfflineService(handlers: OfflineServiceHandlers): void {
  offlineHandlers = { ...offlineHandlers, ...handlers }
}

/**
 * Returns the active user cache scope (`u<userId>`), or `null` when signed out.
 * Guarantees strict per-user isolation across IndexedDB and Cache API.
 */
export function getCacheScope(): string | null {
  try {
    const uid = localStorage.getItem('insight_uid')

    if (hasActiveAuthSession() && uid && /^\d+$/.test(uid) && Number(uid) > 0)
      return `u${uid}`

    if (localStorage.getItem('insight_auth_mode') === 'single')
      return 'u1'
  }
  catch { }

  return null
}

export function getAppLanguage(): string {
  if (offlineHandlers.getLanguage)
    return offlineHandlers.getLanguage()

  try {
    const saved = localStorage.getItem('global-app-language')

    if (saved)
      return normalizeAppLanguage(saved) ?? 'ru'
  }
  catch { }

  return 'ru'
}

export function getCacheLimit() {
  return offlineHandlers.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES
}

async function trimScopeIfOverQuota(scope: string): Promise<void> {
  const limit = getCacheLimit()

  if (limit <= 0)
    return

  const totalBytes = await getTrackedScopeBytes(scope).catch(() => 0)

  if (totalBytes <= limit)
    return

  const targetBytes = Math.floor(limit * 0.8)
  await evictLruForScope(scope, totalBytes - targetBytes).catch(() => {})
}

export async function runWithQuotaRecovery(
  scope: string,
  estimatedBytes: number,
  writeOp: () => Promise<unknown>,
  shouldTrim = false,
): Promise<boolean> {
  async function write() {
    if (await writeOp() === false)
      return false

    if (shouldTrim)
      await trimScopeIfOverQuota(scope)

    return true
  }

  try {
    return await write()
  }
  catch (err) {
    if (!isQuotaError(err)) {
      console.warn('[OfflineService] IndexedDB write failed:', err)

      return false
    }

    const bytesToFree = Math.max(estimatedBytes * 2, 2 * 1024 * 1024)
    const freed = await evictLruForScope(scope, bytesToFree).catch(() => 0)

    if (freed > 0) {
      try {
        return await write()
      }
      catch (retryErr) {
        if (!isQuotaError(retryErr))
          return false
      }
    }

    if (getCacheScope() === scope)
      offlineHandlers.onQuotaExceeded?.()

    return false
  }
}

export async function safeRead<T>(readOp: () => Promise<T | undefined>, onCorrupted?: () => Promise<unknown>): Promise<T | null> {
  try {
    return (await readOp()) ?? null
  }
  catch (err) {
    console.error('[OfflineService] Error reading from IndexedDB:', err)
    await onCorrupted?.().catch(() => {})

    return null
  }
}
