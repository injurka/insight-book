import type { IPluginRepository } from '../contract'
import type { UserPluginRecord } from '~/01.shared/types/models'
import { z } from 'zod'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { captureQueryScope, currentAccountId } from '~/01.shared/lib/query-keys'
import { UserPluginRecordSchema } from '~/01.shared/types/schemas/plugin.schema'
import { getCachedPlugin, pluginStorageScope } from './plugin-storage'

const installation = UserPluginRecordSchema.refine(record => String(record.userId) === currentAccountId())
const installations = z.array(installation)

function readSelection(): UserPluginRecord[] {
  const scope = pluginStorageScope()

  if (!scope)
    return []

  try {
    const data = localStorage.getItem(`plugin-list:${scope}`)

    return data ? installations.parse(JSON.parse(data)) : []
  }
  catch {
    return []
  }
}

function saveSelection(records: UserPluginRecord[]) {
  const scope = pluginStorageScope()

  if (!scope)
    return

  const key = `plugin-list:${scope}`

  try {
    // Drop the previous selection even if quota prevents saving its replacement.
    localStorage.removeItem(key)

    if (records.length)
      localStorage.setItem(key, JSON.stringify(records, ['userId', 'pluginId', 'manifestUrl', 'isEnabled']))
  }
  catch (error) {
    console.warn('[Plugins] Failed to save offline selection', error)
  }
}

export class DefaultPluginRepository implements IPluginRepository {
  private revision = 0
  private lastRequest = 0

  async getCachedManifest(id: string, url: string) {
    const record = await getCachedPlugin(url)

    if (record?.pluginId === id && record.manifestUrl === url)
      return record.manifest
  }

  private async fetchList(request: number, isCurrent: () => boolean) {
    const raw = await api.plugins.getMyPlugins()

    if (!isCurrent() || request < this.revision)
      throw new DOMException('Plugin list superseded', 'AbortError')

    const records = applyAcl(installations, raw, 'plugin.getMyPlugins()')
    this.revision = request
    saveSelection(records)

    return records
  }

  async getMyPlugins({ networkOnly = false } = {}) {
    if (!networkOnly && isEffectivelyOffline())
      return readSelection()

    const isCurrent = captureQueryScope()
    const request = ++this.lastRequest

    try {
      return await this.fetchList(request, isCurrent)
    }
    catch (error) {
      if (!isCurrent())
        throw error

      if (request < this.revision || canUseOfflineFallback(error)) {
        if (!networkOnly)
          return readSelection()
      }
      else {
        this.revision = request
        saveSelection([])
      }

      throw error
    }
  }

  private remember(pluginId: string, record?: UserPluginRecord) {
    this.revision = ++this.lastRequest
    const selection = readSelection().filter(item => item.pluginId !== pluginId)

    if (record)
      selection.push(record)

    saveSelection(selection)
  }

  private async persist(pluginId: string, write: () => Promise<UserPluginRecord>) {
    const isCurrent = captureQueryScope()
    const result = await write()

    if (!isCurrent())
      throw new DOMException('Session changed', 'AbortError')

    const record = installation.parse(result)

    if (record.pluginId !== pluginId)
      throw new Error('Unexpected plugin identity')

    this.remember(pluginId, record)

    return record
  }

  installPlugin(data: { pluginId: string, manifestUrl: string, settings?: string | null, isEnabled?: boolean }) {
    return this.persist(data.pluginId, () => api.plugins.installPlugin(data))
  }

  updatePlugin(pluginId: string, data: { isEnabled?: boolean, settings?: string | null }) {
    return this.persist(pluginId, () => api.plugins.updatePlugin(pluginId, data))
  }

  async uninstallPlugin(pluginId: string) {
    const isCurrent = captureQueryScope()
    const result = await api.plugins.uninstallPlugin(pluginId)

    if (result.success && isCurrent())
      this.remember(pluginId)

    return result
  }
}
