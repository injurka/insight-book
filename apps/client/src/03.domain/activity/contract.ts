import type { ActivitySection, ActivityStatsDomain, ActivityTokensDomain, QueuedProductEvent } from '~/01.shared/types/schemas/activity.schema'

export interface IActivityRepository {
  getStats: () => Promise<ActivityStatsDomain>
  getTokens: (period: string) => Promise<ActivityTokensDomain>
  sendHeartbeat: (seconds: number, section: ActivitySection, options?: { keepalive?: boolean }) => Promise<void>
  sendEvents: (events: QueuedProductEvent[], options?: { keepalive?: boolean }) => Promise<void>
}
