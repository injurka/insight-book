import type { ISubscriptionRepository } from '../contract'
import { z } from 'zod'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { SubscriptionTierSchema } from '~/01.shared/types/schemas/subscription.schema'

export class DefaultSubscriptionRepository implements ISubscriptionRepository {
  async getTiers(lang: string) {
    const raw = await api.subscriptions.getTiers(lang)

    return applyAcl(z.array(SubscriptionTierSchema), raw, `subscription.getTiers(${lang})`)
  }
}

export const subscriptionRepository: ISubscriptionRepository = new DefaultSubscriptionRepository()
