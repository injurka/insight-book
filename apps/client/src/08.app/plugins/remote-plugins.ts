import type { InsightBookPlugin, InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import type { Router } from 'vue-router'
import type { PluginManager } from './plugin-manager.types'
import { init, loadRemote, registerRemotes } from '@module-federation/enhanced/runtime'
import { z } from 'zod'
import { BASE_API_URL, request } from '~/00.infrastructure/http/api.service'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { getCachedPlugin, saveCachedPlugin } from '~/03.domain/plugin/storage'

let mfRuntimeInitialized = false

function ensureMfRuntime() {
  if (mfRuntimeInitialized)
    return

  init({
    name: 'insight_book_host',
    remotes: [],
  })
  mfRuntimeInitialized = true
}

/** Преобразует id плагина в допустимое имя Module Federation remote */
function toMfRemoteName(pluginId: string) {
  return `plugin_${pluginId.replace(/\W/g, '_')}`
}

async function loadModule(id: string, remoteEntryUrl: string) {
  ensureMfRuntime()
  const remoteName = toMfRemoteName(id)
  registerRemotes([{ name: remoteName, entry: remoteEntryUrl, type: 'module' }])
  const module = await loadRemote<{ default: InsightBookPlugin }>(`${remoteName}/Plugin`)

  if (!module?.default)
    throw new Error('Плагин не экспортирует default (InsightBookPlugin) из expose "./Plugin"')

  return module.default
}

export function createRemoteLoader({ plugins, install, uninstall }: Pick<PluginManager, 'plugins' | 'install' | 'uninstall'>, remotePluginIds: Set<string>) {
  const styleElementsByPlugin = new Map<string, Set<HTMLLinkElement>>()
  const removePluginStyles = (pluginId: string) => {
    const links = styleElementsByPlugin.get(pluginId)

    if (!links)
      return

    for (const link of links)
      link.remove()

    styleElementsByPlugin.delete(pluginId)
  }

  const resolveManifestBaseUrl = (manifestUrl: string): string => {
    if (/^https?:\/\//i.test(manifestUrl))
      return manifestUrl

    const apiBase = BASE_API_URL && /^https?:\/\//i.test(BASE_API_URL)
      ? BASE_API_URL
      : (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'http://localhost')

    return new URL(manifestUrl, apiBase).toString()
  }

  const fetchRemoteManifest = async (manifestUrl: string): Promise<{ manifest: InsightBookPluginManifest, remoteEntryUrl: string } | null> => {
    try {
      const manifestResult = z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        version: z.string().min(1),
        description: z.string().optional(),
        icon: z.string().optional(),
        source: z.string().optional(),
        styleUrl: z.string().optional(),
        entryUrl: z.string().min(1),
      }).safeParse(await request<unknown>(manifestUrl, {
        timeout: 20_000,
        silentErrors: true,
        headers: { 'Cache-Control': 'no-cache' },
      }))

      if (!manifestResult.success)
        throw new Error('Invalid manifest format: id, name, version and entryUrl are required.')

      const manifest: InsightBookPluginManifest = manifestResult.data

      const baseUrl = resolveManifestBaseUrl(manifestUrl)
      const remoteEntryUrl = new URL(manifest.entryUrl, baseUrl).toString()
      await saveCachedPlugin(
        manifest.id,
        manifestUrl,
        manifest,
        remoteEntryUrl,
      )

      return { manifest, remoteEntryUrl }
    }
    catch (netError) {
      console.warn(`[Plugin Manager] Network fetch failed for ${manifestUrl}. Trying offline cache...`, netError)
      const manifestId = manifestUrl.split('/').pop()?.replace('.json', '') || ''
      const cached = await getCachedPlugin(manifestUrl) || await getCachedPlugin(manifestId)

      if (cached)
        return { manifest: cached.manifest, remoteEntryUrl: cached.remoteEntryUrl }

      console.error(`[Plugin Manager] Plugin at ${manifestUrl} could not be loaded from network or offline cache.`)

      return null
    }
  }

  async function loadStyles(manifest: InsightBookPluginManifest, manifestUrl: string) {
    if (!manifest.styleUrl || typeof document === 'undefined')
      return

    const styleUrl = new URL(manifest.styleUrl, resolveManifestBaseUrl(manifestUrl)).toString()
    const existingStyle = document.querySelector<HTMLLinkElement>(`link[rel="stylesheet"][href="${styleUrl}"]`)

    if (!existingStyle) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = styleUrl
      link.dataset.pluginId = manifest.id

      await new Promise<void>((resolve, reject) => {
        link.onload = () => resolve()
        link.onerror = () => {
          link.remove()
          reject(new Error(`Failed to load plugin stylesheet: ${styleUrl}`))
        }
        document.head.appendChild(link)
      })

      const links = styleElementsByPlugin.get(manifest.id) ?? new Set<HTMLLinkElement>()
      links.add(link)
      styleElementsByPlugin.set(manifest.id, links)
    }
  }

  const pending = new Map<string, { task: Promise<InsightBookPlugin | null>, isCurrent: () => boolean }>()

  function loadRemotePlugin(manifestUrl: string, router: Router) {
    const previous = pending.get(manifestUrl)

    if (previous?.isCurrent())
      return previous.task

    const isCurrent = captureQueryScope()
    const task = activate(manifestUrl, router, isCurrent).finally(() => {
      if (pending.get(manifestUrl)?.task === task)
        pending.delete(manifestUrl)
    })
    pending.set(manifestUrl, { task, isCurrent })

    return task
  }

  async function installRemote(plugin: InsightBookPlugin, router: Router, isCurrent: () => boolean) {
    await install(null, router, [plugin])

    if (!plugins.includes(plugin))
      throw new Error('Plugin activation failed')

    if (!isCurrent()) {
      await uninstall(plugin.id, router)

      return null
    }

    remotePluginIds.add(plugin.id)

    return plugin
  }

  async function activate(manifestUrl: string, router: Router, isCurrent: () => boolean): Promise<InsightBookPlugin | null> {
    const fetchedData = await fetchRemoteManifest(manifestUrl)

    if (!fetchedData || !isCurrent())
      return null

    const { manifest, remoteEntryUrl } = fetchedData
    const installed = plugins.find(item => item.id === manifest.id)

    if (installed)
      return remotePluginIds.has(manifest.id) ? installed : null

    try {
      await loadStyles(manifest, manifestUrl)

      if (!isCurrent())
        throw new DOMException('Plugin session ended', 'AbortError')

      const plugin = await loadModule(manifest.id, remoteEntryUrl)

      if (!isCurrent() || plugin.id !== manifest.id)
        throw new Error('Plugin identity or active session changed')

      return await installRemote(plugin, router, isCurrent)
    }
    catch (err) {
      removePluginStyles(manifest.id)
      console.error(`[Plugin Manager] Failed to load remote plugin via Module Federation from ${remoteEntryUrl}:`, err)

      return null
    }
  }

  return { loadRemotePlugin, removePluginStyles }
}
