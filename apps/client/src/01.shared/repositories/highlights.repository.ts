import type { Highlight, LlmAnalysis } from '~/01.shared/types/models'
import { z } from 'zod'
import { applyAcl } from '~/01.shared/lib/acl'
import { getAuthContext } from '~/01.shared/lib/auth-context'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { api } from '~/01.shared/services/api.service'
import { offlineService } from '~/01.shared/services/offline.service'
import { generateIdempotencyKey, outboxService } from '~/01.shared/services/outbox.service'
import { HighlightSchema } from '~/01.shared/types/schemas/highlight.schema'

export interface IHighlightsRepository {
  list: (bookId?: number) => Promise<Highlight[]>
  create: (data: {
    bookId: number
    text: string
    color: string
    mangaAnchor?: string | null
    pageNum: number
    chapter?: string | null
    translation?: string | null
    note?: string | null
    analysisData?: LlmAnalysis | null
  }) => Promise<Highlight>
  update: (id: number, data: Partial<Highlight>) => Promise<Highlight>
  delete: (id: number) => Promise<{ success: boolean }>
  saveLocalHighlights: (bookId: number, highlights: Highlight[]) => Promise<void>
}

export class DefaultHighlightsRepository implements IHighlightsRepository {
  async list(bookId?: number): Promise<Highlight[]> {
    try {
      const raw = await api.highlights.list(bookId)
      const data = applyAcl(z.array(HighlightSchema), raw, 'highlights.list()')

      if (bookId)
        await offlineService.saveHighlights(bookId, data).catch(() => {})

      return data
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error

      if (bookId) {
        const offlineData = await offlineService.getHighlights(bookId)

        if (offlineData)
          return applyAcl(z.array(HighlightSchema), offlineData, 'highlights.list() [offline]')
      }

      throw error
    }
  }

  async create(data: Parameters<IHighlightsRepository['create']>[0]): Promise<Highlight> {
    const account = getAuthContext().userId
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

      return applyAcl(HighlightSchema, raw, 'highlights.create()')
    }
    catch (error) {
      if (account === getAuthContext().userId && canUseOfflineFallback(error))
        return queueOfflineCreate()

      throw error
    }
  }

  async update(id: number, data: Partial<Highlight>): Promise<Highlight> {
    const queueOfflineUpdate = async (): Promise<Highlight> => {
      await outboxService.enqueueHighlightUpdate(id, data)
      const fallback: Record<string, unknown> = {
        id,
        userId: getAuthContext().userId ?? 0,
        bookId: 0,
        text: '',
        color: 'yellow',
        pageNum: 1,
        chapter: null,
        translation: null,
        note: null,
        analysisData: null,
        createdAt: new Date().toISOString(),
        ...data,
      }

      return applyAcl(HighlightSchema, fallback, `highlights.update(${id}) [offline]`)
    }

    if (id < 0 || isEffectivelyOffline())
      return queueOfflineUpdate()

    try {
      const raw = await api.highlights.update(id, data)

      return applyAcl(HighlightSchema, raw, `highlights.update(${id})`)
    }
    catch (error) {
      if (canUseOfflineFallback(error))
        return queueOfflineUpdate()

      throw error
    }
  }

  async delete(id: number): Promise<{ success: boolean }> {
    if (id < 0 || isEffectivelyOffline()) {
      await outboxService.enqueueHighlightDelete(id)

      return { success: true }
    }

    try {
      return await api.highlights.delete(id)
    }
    catch (error) {
      if (canUseOfflineFallback(error)) {
        await outboxService.enqueueHighlightDelete(id)

        return { success: true }
      }

      throw error
    }
  }

  async saveLocalHighlights(bookId: number, highlights: Highlight[]) {
    await offlineService.saveHighlights(bookId, highlights)
  }
}

export const highlightsRepository: IHighlightsRepository = new DefaultHighlightsRepository()
