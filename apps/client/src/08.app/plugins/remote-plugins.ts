import type { InsightBookPlugin, InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import type { Router } from 'vue-router'
import type { PluginManager, RemotePluginOptions } from './plugin-manager.types'
import { init, loadRemote, registerRemotes } from '@module-federation/enhanced/runtime'
import { z } from 'zod'
import { BASE_API_URL, request } from '~/00.infrastructure/http/api.service'
import { isEffectivelyOffline } from '~/01.shared/lib/network-state'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { getCachedPlugin, saveCachedPlugin } from '~/03.domain/plugin/storage'

const manifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string().optional(),
  icon: z.string().optional(),
  source: z.string().optional(),
  styleUrl: z.string().optional(),
  entryUrl: z.string().min(1),
})

async function fetchRemoteManifest(manifestUrl: string) {
  if (!isEffectivelyOffline()) {
    try {
      return manifestSchema.parse(await request<unknown>(manifestUrl, {
        timeout: 20_000,
        silentErrors: true,
        headers: { 'Cache-Control': 'no-cache' },
      }))
    }
    catch (error) {
      if (!canUseOfflineFallback(error))
        throw error
    }
  }

  const cached = await getCachedPlugin(manifestUrl)

  return manifestSchema.parse(cached?.manifest)
}

let mfRuntimeInitialized = false
const remoteEntries = new Map<string, string>()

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
  // Federation keeps registered modules across sign-outs and ignores repeated names by default.
  const previous = remoteEntries.get(remoteName)
  const remote = { name: remoteName, entry: remoteEntryUrl, type: 'module' as const }

  if (previous && previous !== remoteEntryUrl)
    registerRemotes([remote], { force: true })
  else
    registerRemotes([remote])

  remoteEntries.set(remoteName, remoteEntryUrl)
  const module = await loadRemote<{ default: InsightBookPlugin }>(`${remoteName}/Plugin`)

  if (!module?.default)
    throw new Error('Плагин не экспортирует default (InsightBookPlugin) из expose "./Plugin"')

  return module.default
}

export function createRemoteLoader({ plugins, install, uninstall }: Pick<PluginManager, 'plugins' | 'install' | 'uninstall'>, remotePlugins: Map<string, string>) {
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

  const pending = new Map<string, { task: Promise<InsightBookPlugin | null>, isCurrent: () => boolean, expectedId?: string }>()

  function cancelPending(id: string) {
    for (const [url, load] of pending) {
      if (load.expectedId === id)
        pending.delete(url)
    }
  }

  function loadRemotePlugin(manifestUrl: string, router: Router, options: RemotePluginOptions = {}) {
    const previous = pending.get(manifestUrl)

    if (previous?.isCurrent())
      return previous.task.then(plugin => options.expectedId && plugin?.id !== options.expectedId ? null : plugin)

    const inSession = captureQueryScope()
    const isCurrent = (): boolean => inSession() && pending.get(manifestUrl)?.isCurrent === isCurrent
    const task = activate(
      manifestUrl,
      router,
      options,
      isCurrent,
    ).finally(() => {
      if (pending.get(manifestUrl)?.task === task)
        pending.delete(manifestUrl)
    })
    pending.set(manifestUrl, { task, isCurrent, expectedId: options.expectedId })

    return task
  }

  async function activate(
    manifestUrl: string,
    router: Router,
    options: RemotePluginOptions,
    isCurrent: () => boolean,
  ): Promise<InsightBookPlugin | null> {
    let manifest: InsightBookPluginManifest

    try {
      manifest = await fetchRemoteManifest(manifestUrl)
    }
    catch (error) {
      console.warn('[Plugin Manager] Manifest unavailable', error)

      return null
    }

    if (!isCurrent() || (options.expectedId && manifest.id !== options.expectedId))
      return null

    const installed = plugins.find(item => item.id === manifest.id)

    if (installed)
      return remotePlugins.get(manifest.id) === manifestUrl ? installed : null

    return installRemote(
      manifest,
      manifestUrl,
      router,
      options,
      isCurrent,
    )
  }

  async function installRemote(
    manifest: InsightBookPluginManifest,
    manifestUrl: string,
    router: Router,
    { app }: RemotePluginOptions,
    isCurrent: () => boolean,
  ) {
    try {
      const remoteEntryUrl = new URL(manifest.entryUrl, resolveManifestBaseUrl(manifestUrl)).toString()
      await loadStyles(manifest, manifestUrl)

      if (!isCurrent())
        throw new DOMException('Plugin session ended', 'AbortError')

      const plugin = await loadModule(manifest.id, remoteEntryUrl)

      if (!isCurrent() || plugin.id !== manifest.id)
        throw new Error('Plugin identity or active session changed')

      await install(app ?? null, router, [plugin])

      if (!plugins.includes(plugin))
        throw new Error('Plugin activation failed')

      if (!isCurrent()) {
        await uninstall(plugin.id, router)

        return null
      }

      remotePlugins.set(plugin.id, manifestUrl)
      await saveCachedPlugin(
        manifest.id,
        manifestUrl,
        manifest,
        remoteEntryUrl,
      )

      return isCurrent() ? plugin : null
    }
    catch (err) {
      removePluginStyles(manifest.id)
      console.error('[Plugin Manager] Failed to load remote plugin', err)

      return null
    }
  }

  return { loadRemotePlugin, removePluginStyles, cancelPending }
}
