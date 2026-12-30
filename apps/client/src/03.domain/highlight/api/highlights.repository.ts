import type { HighlightChanges, HighlightUpdate, IHighlightsRepository } from '../contract'
import type { Highlight } from '~/01.shared/types/models'
import { z } from 'zod'
import { captureCacheRead } from '~/00.infrastructure/database/cache-revision'
import { cacheCreatedHighlight, commitHighlight, getNotebook, saveNotebook } from '~/00.infrastructure/database/highlight-cache'
import { getCacheScope, offlineService } from '~/00.infrastructure/database/offline.service'
import { guardRequest } from '~/00.infrastructure/database/request-context'
import { api } from '~/00.infrastructure/http/api.service'
import { generateIdempotencyKey, outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { HighlightSchema } from '~/01.shared/types/schemas/highlight.schema'

async function readHighlights(scope: string | null, guard: () => void, bookId?: number) {
  const current = captureCacheRead('highlights')
  const project = (items: Highlight[]) => scope
    ? outboxService.projectHighlights(scope, items, bookId)
    : items

  try {
    const raw = await api.highlights.list(bookId)
    guard()
    const items = applyAcl(z.array(HighlightSchema), raw, 'highlights.list()')
    let projected = items
    const fresh = await current(guard, async () => {
      projected = await project(items)
      guard()

      if (bookId)
        await offlineService.saveHighlights(bookId, projected)
      else if (scope)
        await saveNotebook(scope, projected)
    })
    guard()

    return fresh ? projected : null
  }
  catch (error) {
    guard()

    if (!canUseOfflineFallback(error))
      throw error

    const cached = bookId ? await offlineService.getHighlights(bookId) : scope && await getNotebook(scope)
    guard()
    const items = await project(applyAcl(z.array(HighlightSchema), cached ?? [], 'highlights.list() [offline]'))
    guard()

    if (!cached && !items.length)
      throw error

    return items
  }
}

async function writeHighlight<T>(id: number, send: () => Promise<T>, enqueue: () => Promise<T>) {
  const guard = guardRequest()

  return outboxService.serializeHighlightWrite(id, async () => {
    guard()
    const queue = id < 0 || isEffectivelyOffline() || await outboxService.hasQueuedHighlight(id).catch(() => false)
    guard()

    if (!queue) {
      try {
        const result = await send()
        guard()

        return result
      }
      catch (error) {
        guard()

        if (!canUseOfflineFallback(error))
          throw error
      }
    }

    const result = await enqueue()
    guard()

    if (queue && !isEffectivelyOffline())
      void outboxService.flush().catch(() => {})

    return result
  })
}

export class DefaultHighlightsRepository implements IHighlightsRepository {
  async list(bookId?: number): Promise<Highlight[]> {
    const guard = guardRequest()
    const scope = getCacheScope()
    const read = () => readHighlights(scope, guard, bookId)
    const result = await read() ?? await read()
    guard()

    if (!result)
      throw new DOMException('Highlights changed during request', 'AbortError')

    return result
  }

  async create(data: Parameters<IHighlightsRepository['create']>[0]): Promise<Highlight> {
    const guard = guardRequest()
    const account = getAuthContext().userId
    const scope = getCacheScope()
    const idempotencyKey = generateIdempotencyKey()
    const online = !isEffectivelyOffline()
    const queueOfflineCreate = async (): Promise<Highlight> => {
      const [high, low] = crypto.getRandomValues(new Uint32Array(2))
      const tempId = -(high * 0x100000 + (low >>> 12) + 1)
      const auth = getAuthContext()
      await outboxService.enqueueHighlightCreate(
        tempId,
        data,
        idempotencyKey,
        online,
      )
      guard()

      return applyAcl(HighlightSchema, {
        id: tempId,
        userId: auth.userId ?? 0,
        bookId: data.bookId,
        text: data.text,
        color: data.color,
        pageNum: data.pageNum,
        mangaAnchor: data.mangaAnchor,
        chapter: data.chapter ?? null,
        translation: data.translation ?? null,
        note: data.note ?? null,
        analysisData: data.analysisData ?? null,
        createdAt: new Date().toISOString(),
      }, 'highlights.create() [offline]')
    }

    if (!online)
      return queueOfflineCreate()

    try {
      const raw = await api.highlights.create(data, { idempotencyKey })
      guard()
      const created = applyAcl(HighlightSchema, raw, 'highlights.create()')

      if (scope)
        await cacheCreatedHighlight(scope, created).catch(() => {})

      guard()

      return created
    }
    catch (error) {
      guard()

      if (account === getAuthContext().userId && canUseOfflineFallback(error))
        return queueOfflineCreate()

      throw error
    }
  }

  async update(id: number, data: HighlightChanges): Promise<HighlightUpdate> {
    const scope = getCacheScope()

    return writeHighlight<HighlightUpdate>(id, async () => {
      const raw = await api.highlights.update(id, data)
      const updated = applyAcl(HighlightSchema, raw, `highlights.update(${id})`)

      if (scope)
        await commitHighlight(scope, id, updated).catch(() => {})

      return updated
    }, async () => {
      await outboxService.enqueueHighlightUpdate(id, data)

      return { ...data, id }
    })
  }

  async delete(id: number): Promise<{ success: boolean }> {
    const scope = getCacheScope()

    return writeHighlight(id, async () => {
      const result = await api.highlights.delete(id)

      if (scope && result.success)
        await commitHighlight(scope, id, null).catch(() => {})

      return result
    }, async () => {
      await outboxService.enqueueHighlightDelete(id)

      return { success: true }
    })
  }

  async saveLocalHighlights(bookId: number, highlights: Highlight[]) {
    await offlineService.saveHighlights(bookId, highlights)
  }
}

export const highlightsRepository: IHighlightsRepository = new DefaultHighlightsRepository()
