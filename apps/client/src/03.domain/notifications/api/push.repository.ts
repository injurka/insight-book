import type { IPushRepository } from '../contract'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { VapidPublicKeyResponseSchema } from '~/01.shared/types/schemas/push.schema'

export class DefaultPushRepository implements IPushRepository {
  async subscribeWeb(sub: PushSubscription) {
    await api.push.subscribe(sub)
  }

  async unsubscribeWeb(endpoint: string) {
    await api.push.unsubscribe(endpoint)
  }

  async getVapidPublicKey() {
    const raw = await api.push.getVapidPublicKey()
    const data = applyAcl(VapidPublicKeyResponseSchema, raw, 'push.getVapidPublicKey()')

    return data.publicKey
  }

  async updateSettings(settings: { targetDeckId: number | 'all', timeStart: string, timeEnd: string, timezone: string, uiLanguage: string, pushCount: number }) {
    await api.push.updateSettings(settings)
  }
}

export const pushRepository: IPushRepository = new DefaultPushRepository()
