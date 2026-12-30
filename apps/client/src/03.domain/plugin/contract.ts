import type { InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import type { CatalogPluginRecord, UploadProgress, UserPluginRecord } from '~/01.shared/types/models'

export interface ICatalogPluginRepository {
  getApproved: () => Promise<CatalogPluginRecord[]>
  getMy: () => Promise<CatalogPluginRecord[]>
  upload: (file: File, pluginId?: string, onUploadProgress?: (progress: UploadProgress) => void) => Promise<CatalogPluginRecord>
  delete: (id: string) => Promise<{ success: boolean }>
  deleteVersion: (id: string, version: string) => Promise<{ success: boolean }>
}

export interface IPluginRepository {
  getCachedManifest: (id: string, url: string) => Promise<InsightBookPluginManifest | undefined>
  getMyPlugins: (options?: { networkOnly?: boolean }) => Promise<UserPluginRecord[]>
  installPlugin: (data: { pluginId: string, manifestUrl: string, settings?: string | null, isEnabled?: boolean }) => Promise<UserPluginRecord>
  updatePlugin: (pluginId: string, data: { isEnabled?: boolean, settings?: string | null }) => Promise<UserPluginRecord>
  uninstallPlugin: (pluginId: string) => Promise<{ success: boolean }>
}
