import type { SubscriptionTier } from '~/01.shared/types/models'

export interface ISubscriptionRepository {
  getTiers: (lang: string) => Promise<SubscriptionTier[]>
}
