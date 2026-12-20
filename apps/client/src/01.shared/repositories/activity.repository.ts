import type { ActivitySection, ActivityStatsDomain, ActivityTokensDomain, QueuedProductEvent } from '~/01.shared/types/schemas/activity.schema'
import { applyAcl } from '~/01.shared/lib/acl'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { api } from '~/01.shared/services/api.service'
import { generateIdempotencyKey, outboxService } from '~/01.shared/services/outbox.service'
import { ActivityStatsSchema, ActivityTokensSchema } from '~/01.shared/types/schemas/activity.schema'

export interface IActivityRepository {
  getStats: () => Promise<ActivityStatsDomain>
  getTokens: (period: string) => Promise<ActivityTokensDomain>
  sendHeartbeat: (seconds: number, section: ActivitySection, options?: { keepalive?: boolean }) => Promise<void>
  sendEvents: (events: QueuedProductEvent[], options?: { keepalive?: boolean }) => Promise<void>
}

export class DefaultActivityRepository implements IActivityRepository {
  async getStats(): Promise<ActivityStatsDomain> {
    const raw = await api.activity.getStats()

    return applyAcl(ActivityStatsSchema, raw, 'activity.getStats()')
  }

  async getTokens(period: string): Promise<ActivityTokensDomain> {
    const raw = await api.activity.getTokens(period)

    return applyAcl(ActivityTokensSchema, raw, 'activity.getTokens()')
  }

  async sendHeartbeat(seconds: number, section: ActivitySection, options?: { keepalive?: boolean }): Promise<void> {
    const payload = { seconds, section, occurredAt: new Date().toISOString() }
    const idempotencyKey = generateIdempotencyKey()
    // Persist before the request so closing the WebView does not discard the interval.
    await outboxService.enqueueHeartbeat(payload, idempotencyKey)

    if (!isEffectivelyOffline()) {
      if (options?.keepalive)
        void api.activity.sendHeartbeat(payload, { keepalive: true, idempotencyKey }).catch(() => {})
      else
        void outboxService.flush().catch(() => {})
    }
  }

  async sendEvents(events: QueuedProductEvent[], options?: { keepalive?: boolean }): Promise<void> {
    await api.activity.sendEvents(events, options)
  }
}

export const activityRepository: IActivityRepository = new DefaultActivityRepository()
