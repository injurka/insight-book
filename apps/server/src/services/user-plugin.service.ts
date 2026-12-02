import type { UserPluginRepository } from '../repositories/user-plugin.repository'
import { and, eq } from 'drizzle-orm'
import { ALLOWED_ORIGINS, NODE_ENV } from '../config'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { catalogPlugins, catalogPluginVersions, users } from '../db/schema'
import { userPluginRepository } from '../repositories/user-plugin.repository'
import { AppError } from '../utils/errors'

function extractApprovedManifestPath(rawManifestUrl: string): string | null {
  const trimmed = rawManifestUrl.trim()

  if (trimmed.startsWith('/api/catalog/plugins/files/')) {
    return trimmed
  }

  try {
    const parsed = new URL(trimmed)

    if (
      parsed.pathname.startsWith('/api/catalog/plugins/files/')
      && (ALLOWED_ORIGINS.has(parsed.origin) || parsed.hostname.endsWith('.insight-book.ru') || parsed.hostname === 'insight-book.ru')
    ) {
      return parsed.pathname
    }
  }
  catch {
    return null
  }

  return null
}

async function isAdminUser(userId: number): Promise<boolean> {
  const [user] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)

  return user?.role === 'admin'
}

async function isApprovedCatalogManifest(pluginId: string, manifestUrl: string): Promise<boolean> {
  const manifestPath = extractApprovedManifestPath(manifestUrl)

  if (!manifestPath)
    return false

  const [approvedCurrent] = await db
    .select({ id: catalogPlugins.id })
    .from(catalogPlugins)
    .where(and(eq(catalogPlugins.id, pluginId), eq(catalogPlugins.manifestUrl, manifestPath), eq(catalogPlugins.status, 'approved')))
    .limit(1)

  if (approvedCurrent)
    return true

  const [approvedVersion] = await db
    .select({ pluginId: catalogPluginVersions.pluginId })
    .from(catalogPluginVersions)
    .where(and(eq(catalogPluginVersions.pluginId, pluginId), eq(catalogPluginVersions.manifestUrl, manifestPath), eq(catalogPluginVersions.status, 'approved')))
    .limit(1)

  return Boolean(approvedVersion)
}

export class UserPluginService {
  constructor(private userPluginRepo: UserPluginRepository = userPluginRepository) {}

  async getUserPlugins(userId: number) {
    return this.userPluginRepo.findMany(userId)
  }

  async installPlugin(userId: number, body: {
    pluginId: string
    manifestUrl: string
    settings?: string | null
    isEnabled?: boolean
  }) {
    if (!body.pluginId || !body.manifestUrl) {
      throw new AppError(400, ERROR_CODES.PLUGIN.INVALID_MANIFEST, 'pluginId and manifestUrl are required')
    }

    if (NODE_ENV === 'production') {
      const admin = await isAdminUser(userId)

      if (!admin) {
        const approved = await isApprovedCatalogManifest(body.pluginId, body.manifestUrl)

        if (!approved) {
          throw new AppError(403, ERROR_CODES.AUTH.FORBIDDEN, 'Only approved catalog plugins can be installed by non-admin users')
        }
      }
    }

    return this.userPluginRepo.upsert({
      userId,
      pluginId: body.pluginId,
      manifestUrl: body.manifestUrl,
      settings: body.settings ?? null,
      isEnabled: body.isEnabled ?? true,
    })
  }

  async updatePlugin(userId: number, pluginId: string, body: {
    isEnabled?: boolean
    settings?: string | null
  }) {
    const updated = await this.userPluginRepo.update(userId, pluginId, body)

    if (!updated) {
      throw new AppError(404, ERROR_CODES.PLUGIN.NOT_FOUND, 'Plugin not found')
    }

    return updated
  }

  async uninstallPlugin(userId: number, pluginId: string) {
    const deleted = await this.userPluginRepo.delete(userId, pluginId)

    if (!deleted) {
      throw new AppError(404, ERROR_CODES.PLUGIN.NOT_FOUND, 'Plugin not found')
    }

    return { success: true }
  }
}

export const userPluginService = new UserPluginService()
