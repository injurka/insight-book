import type { ICatalogPluginRepository } from '../contract'
import type { UploadProgress } from '~/01.shared/types/models'
import { z } from 'zod'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { CatalogPluginRecordSchema } from '~/01.shared/types/schemas/catalog-plugin.schema'

export class DefaultCatalogPluginRepository implements ICatalogPluginRepository {
  async getApproved() {
    const raw = await api.catalogPlugins.getApproved()

    return applyAcl(z.array(CatalogPluginRecordSchema), raw, 'catalogPlugin.getApproved()')
  }

  async getMy() {
    const raw = await api.catalogPlugins.getMy()

    return applyAcl(z.array(CatalogPluginRecordSchema), raw, 'catalogPlugin.getMy()')
  }

  async upload(file: File, pluginId?: string, onUploadProgress?: (progress: UploadProgress) => void) {
    return api.catalogPlugins.upload(file, pluginId, onUploadProgress)
  }

  async delete(id: string) {
    return api.catalogPlugins.delete(id)
  }

  async deleteVersion(id: string, version: string) {
    return api.catalogPlugins.deleteVersion(id, version)
  }
}

export const catalogPluginRepository: ICatalogPluginRepository = new DefaultCatalogPluginRepository()
