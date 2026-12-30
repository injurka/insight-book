import type { InsightBookPlugin, InsightBookPluginManifest } from '@injurka/insight-book-plugin-api'
import type { App } from 'vue'
import type { Router } from 'vue-router'
import type { RemotePluginOptions } from './plugin-manager.types'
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

function reportLoadFailure(err: unknown) {
  if (!(err instanceof DOMException && err.name === 'AbortError'))
    console.error('[Plugin Manager] Failed to load remote plugin', err)
}

export interface RemoteActivation {
  url: string
  isCurrent: () => boolean
}

type InstallRemote = (app: App | null, router: Router, plugin: InsightBookPlugin, activation: RemoteActivation) => Promise<boolean>

export function createRemoteLoader(plugins: readonly InsightBookPlugin[], remotePlugins: ReadonlyMap<string, string>, install: InstallRemote) {
  const styles = new Map<string, { link: HTMLLinkElement, cancel: () => void }>()

  function removePluginStyles(pluginId: string, owner?: HTMLLinkElement) {
    const style = styles.get(pluginId)

    if (!style || (owner && style.link !== owner))
      return

    styles.delete(pluginId)
    style.cancel()
    style.link.remove()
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
          reject(new Error(`Failed to load plugin stylesheet: ${styleUrl}`))
          removePluginStyles(manifest.id, link)
        }
        styles.set(manifest.id, { link, cancel: () => reject(new DOMException('Plugin stylesheet cancelled', 'AbortError')) })
        document.head.appendChild(link)
      })

      return link
    }
  }

  const pending = new Map<string, { task: Promise<InsightBookPlugin | null>, isCurrent: () => boolean, expectedId?: string, resolvedId?: string }>()

  function cancelPending(id?: string) {
    for (const [url, load] of pending) {
      if (!id || load.expectedId === id || load.resolvedId === id) {
        pending.delete(url)

        if (load.resolvedId)
          removePluginStyles(load.resolvedId)
      }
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

    // Two manifests can describe different releases of the same plugin.
    const load = pending.get(manifestUrl)

    if (!load || [...pending.values()].some(other => other.resolvedId === manifest.id && other.isCurrent()))
      return null

    load.resolvedId = manifest.id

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
    let style: HTMLLinkElement | undefined

    try {
      const remoteEntryUrl = new URL(manifest.entryUrl, resolveManifestBaseUrl(manifestUrl)).toString()
      style = await loadStyles(manifest, manifestUrl)

      if (!isCurrent())
        throw new DOMException('Plugin session ended', 'AbortError')

      const plugin = await loadModule(manifest.id, remoteEntryUrl)

      if (!isCurrent() || plugin.id !== manifest.id)
        throw new Error('Plugin identity or active session changed')

      const active = await install(
        app ?? null,
        router,
        plugin,
        { url: manifestUrl, isCurrent },
      )

      if (!active || !isCurrent())
        throw new DOMException('Plugin activation cancelled', 'AbortError')

      await saveCachedPlugin(
        manifest.id,
        manifestUrl,
        manifest,
        remoteEntryUrl,
      )

      return isCurrent() ? plugin : null
    }
    catch (err) {
      if (style)
        removePluginStyles(manifest.id, style)

      reportLoadFailure(err)

      return null
    }
  }

  return { loadRemotePlugin, removePluginStyles, cancelPending }
}
