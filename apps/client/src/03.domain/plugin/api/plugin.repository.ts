import type { IPluginRepository } from '../contract'
import { z } from 'zod'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { UserPluginRecordSchema } from '~/01.shared/types/schemas/plugin.schema'
import { getCachedPlugin } from './plugin-storage'

export class DefaultPluginRepository implements IPluginRepository {
  async getCachedManifest(id: string, url: string) {
    const record = await getCachedPlugin(url) ?? await getCachedPlugin(id)

    if (record?.pluginId === id && record.manifestUrl === url)
      return record.manifest
  }

  async getMyPlugins() {
    const raw = await api.plugins.getMyPlugins()

    return applyAcl(z.array(UserPluginRecordSchema), raw, 'plugin.getMyPlugins()')
  }

  async installPlugin(data: { pluginId: string, manifestUrl: string, settings?: string | null, isEnabled?: boolean }) {
    return api.plugins.installPlugin(data)
  }

  async updatePlugin(pluginId: string, data: { isEnabled?: boolean, settings?: string | null }) {
    return api.plugins.updatePlugin(pluginId, data)
  }

  async uninstallPlugin(pluginId: string) {
    return api.plugins.uninstallPlugin(pluginId)
  }
}

export const pluginRepository: IPluginRepository = new DefaultPluginRepository()
