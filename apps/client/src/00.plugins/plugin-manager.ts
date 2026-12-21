import type {
  InsightBookPlugin,
  InsightBookPluginApiFacade,
  InsightBookPluginContext,
  InsightBookPluginEventBus,
  InsightBookPluginManifest,
  PluginHttpRequestOptions,
  PluginLlmGeneratePayload,
  PluginLlmGenerateResult,
  PluginUIWidget,
  UIPosition,
} from '@injurka/insight-book-plugin-api'
import type { App, AsyncComponentLoader, Component } from 'vue'
import type { RouteComponent, Router } from 'vue-router'
import { assertReviewGrade, clearPluginContext } from '@injurka/insight-book-plugin-api'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { init, loadRemote, registerRemotes } from '@module-federation/enhanced/runtime'
import { defineAsyncComponent, defineComponent, h, markRaw, reactive } from 'vue'
import { z } from 'zod'
import { defaultRepositories } from '~/00.plugins/di'
import { i18n } from '~/00.plugins/i18n'
import { currentAccountId, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { api, BASE_API_URL, request } from '~/01.shared/services/api.service'
import { createLearningHub } from './learning'
import { getCachedPlugin, removeCachedPlugin, saveCachedPlugin } from './plugin-storage'

export interface PluginNavItem {
  title: string
  titleKey?: string
  icon?: string
  routeName: string
}

export interface ManagedUIWidget extends PluginUIWidget {
  pluginId: string
  component: Component
}

export interface PluginManager {
  install: (app: App | null, router: Router, pluginInstances: InsightBookPlugin[]) => Promise<void>
  uninstall: (pluginId: string, router: Router) => Promise<void>
  unloadRemotePlugins: (router: Router) => Promise<void>
  loadRemotePlugin: (manifestUrl: string, router: Router) => Promise<InsightBookPlugin | null>
  getWidgets: (position: UIPosition) => ManagedUIWidget[]
  registerUIWidget: (pluginId: string, position: UIPosition, id: string, component: Component, props?: Record<string, unknown>) => void
  unregisterUIWidget: (pluginId: string, id: string) => void
  plugins: InsightBookPlugin[]
  navItems: PluginNavItem[]
  uiWidgets: ManagedUIWidget[]
  events: InsightBookPluginEventBus
}

class SimpleEventBus implements InsightBookPluginEventBus {
  private listeners = new Map<string, Set<(data: unknown) => void>>()

  on(event: string, callback: (data: unknown) => void) {
    if (!this.listeners.has(event))
      this.listeners.set(event, new Set())

    this.listeners.get(event)!.add(callback)
  }

  off(event: string, callback: (data: unknown) => void) {
    const set = this.listeners.get(event)

    if (set) {
      set.delete(callback)

      if (set.size === 0)
        this.listeners.delete(event)
    }
  }

  emit(event: string, data?: unknown) {
    const set = this.listeners.get(event)

    if (set) {
      set.forEach((cb) => {
        try {
          cb(data)
        }
        catch (err) {
          console.error(`[Event Bus] Error in listener for event "${event}":`, err)
        }
      })
    }
  }

  clear() {
    this.listeners.clear()
  }
}

const globalEventBus = new SimpleEventBus()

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

function isPluginPageLoader(page: Component): page is AsyncComponentLoader {
  // Match Vue Router's distinction between lazy loaders and functional route components.
  return typeof page === 'function' && !('displayName' in page || 'props' in page || '__vccOpts' in page)
}

function logPluginInfo(message: string) {
  // eslint-disable-next-line no-console -- lifecycle and success messages are informational, not warnings
  console.info(message)
}

function logPluginNotification(message: string, type: 'info' | 'success' | 'warning' | 'error' = 'info') {
  const logMessage = `[Plugin Notify] ${type}: ${message}`

  if (type === 'error') {
    console.error(logMessage)
  }
  else if (type === 'warning') {
    console.warn(logMessage)
  }
  else {
    logPluginInfo(logMessage)
  }
}

function executePluginRequest<T = unknown>(endpoint: string, options?: PluginHttpRequestOptions): Promise<T> {
  const opts = options || {}

  return request<T>(endpoint, {
    method: (opts.method || 'GET') as ('GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD' | 'OPTIONS' | 'CONNECT' | 'TRACE'),
    body: opts.body as BodyInit | Record<string, unknown> | null | undefined,
    headers: opts.headers,
    query: opts.query ?? opts.params,
    withLlm: opts.withLlm,
    silentErrors: opts.silentErrors,
    signal: opts.signal,
  })
}

export function usePluginManager(): PluginManager {
  const plugins = reactive<InsightBookPlugin[]>([])
  const learning = createLearningHub()
  const navItems = reactive<PluginNavItem[]>([])
  const navItemsByPlugin = new Map<string, PluginNavItem[]>()
  const eventListenersByPlugin = new Map<string, Array<{ event: string, callback: (data: unknown) => void }>>()
  const styleElementsByPlugin = new Map<string, Set<HTMLLinkElement>>()
  const translationLocalesByPlugin = new Map<string, Map<string, Record<string, unknown> | undefined>>()
  const installingPluginIds = new Set<string>()
  const remotePluginIds = new Set<string>()
  const uiWidgets = reactive<ManagedUIWidget[]>([])

  const createScopedEventBus = (pluginId: string): InsightBookPluginEventBus => ({
    on(event: string, callback: (data: unknown) => void) {
      globalEventBus.on(event, callback)
      const list = eventListenersByPlugin.get(pluginId) ?? []
      list.push({ event, callback })
      eventListenersByPlugin.set(pluginId, list)
    },
    off(event: string, callback: (data: unknown) => void) {
      globalEventBus.off(event, callback)
      const list = eventListenersByPlugin.get(pluginId)

      if (list) {
        const filtered = list.filter(entry => !(entry.event === event && entry.callback === callback))

        if (filtered.length > 0)
          eventListenersByPlugin.set(pluginId, filtered)
        else
          eventListenersByPlugin.delete(pluginId)
      }
    },
    emit(event: string, data?: unknown) {
      globalEventBus.emit(event, data)
    },
  })

  const createProtectedPluginRouteComponent = (pluginName: string, pageComponent: Component): RouteComponent => {
    const rawPage = markRaw(isPluginPageLoader(pageComponent)
      ? defineAsyncComponent(async () => {
          const page = await pageComponent()

          return 'default' in page ? page.default : page
        })
      : pageComponent)

    return defineComponent({
      name: `PluginRouteBoundary_${pluginName.replace(/\W+/g, '_')}`,
      setup(_, { attrs, slots }) {
        return () => h(KitErrorBoundary, {
          key: String(scopedQueryKey([])[0]),
          label: pluginName,
          fallbackMessage: 'Plugin page encountered an unexpected error',
        }, {
          default: () => h(rawPage, attrs, slots),
        })
      },
    })
  }

  const createApiFacade = (): InsightBookPluginApiFacade => ({
    request: executePluginRequest,
    llm: {
      generate: <T = unknown>(payload: PluginLlmGeneratePayload, options?: Pick<PluginHttpRequestOptions, 'signal'>): Promise<PluginLlmGenerateResult<T>> => {
        return api.llm.generate<T>(payload, options)
      },
    },
    dictionary: {
      getCharacterCandidates: (language, characters) => defaultRepositories.dictionary.candidates(language, characters),
      getWords: async () => {
        try {
          return await defaultRepositories.dictionary.list()
        }
        catch {
          return []
        }
      },
      getDueWords: async (language: string) => {
        return defaultRepositories.dictionary.getReviewQueue({
          lang: language,
          mode: 'srs',
          deckId: 'all',
          difficulty: 'all',
        })
      },
      updateWordStats: async (id: number, score: number) => {
        assertReviewGrade(score)
        await defaultRepositories.dictionary.submitReview(id, score)
      },
      submitGrade: async (wordId: number, grade: number) => {
        assertReviewGrade(grade)
        await defaultRepositories.dictionary.submitReview(wordId, grade)
      },
    },
    reader: {
      getCurrentBook: async () => {
        try {
          const { useReaderStore } = await import('~/05.modules/reader')

          return useReaderStore().currentBook
        }
        catch {
          return null
        }
      },
    },
    user: {
      getStorageScope: () => {
        const account = currentAccountId()

        if (!account)
          return null

        const url = new URL(BASE_API_URL || '/', window.location.origin)

        return JSON.stringify([url.origin, url.pathname.replace(/\/+$/, ''), account])
      },
      getProfile: async () => {
        try {
          const { useAuthStore } = await import('~/01.shared/store/auth.store')

          return useAuthStore().user
        }
        catch {
          return null
        }
      },
    },
    client: api as unknown as Record<string, unknown>,
  })

  const registerUIWidget = (
    pluginId: string,
    position: UIPosition,
    id: string,
    component: Component,
    props?: Record<string, unknown>,
  ) => {
    const existingIndex = uiWidgets.findIndex(widget => widget.pluginId === pluginId && widget.id === id)
    const widget: ManagedUIWidget = {
      id,
      position,
      component: markRaw(component),
      props,
      pluginId,
    }

    if (existingIndex !== -1)
      uiWidgets[existingIndex] = widget

    else
      uiWidgets.push(widget)
  }

  const unregisterUIWidget = (pluginId: string, id: string) => {
    const index = uiWidgets.findIndex(widget => widget.pluginId === pluginId && widget.id === id)

    if (index !== -1)
      uiWidgets.splice(index, 1)
  }

  const getWidgets = (position: UIPosition) => {
    return uiWidgets.filter(widget => widget.position === position)
  }

  const addPluginRoutes = (plugin: InsightBookPlugin, router: Router) => {
    if (plugin.pages) {
      for (const [pathKey, component] of Object.entries(plugin.pages)) {
        const routePath = pathKey === 'index' ? `/plugin/${plugin.id}` : `/plugin/${plugin.id}/${pathKey}`
        const routeName = pathKey === 'index' ? `plugin-${plugin.id}-index` : `plugin-${plugin.id}-${pathKey}`

        router.addRoute({
          path: routePath,
          name: routeName,
          component: createProtectedPluginRouteComponent(plugin.name, component),
          meta: {
            layout: plugin.immersive ? 'immersive' : 'default',
            orientation: plugin.orientation ?? null,
            title: plugin.name,
            titleKey: `plugins.${plugin.id}.navItemTitle`,
          },
        })
      }
    }
  }

  const removePluginRoutes = (plugin: InsightBookPlugin, router: Router) => {
    if (plugin.pages) {
      for (const pathKey of Object.keys(plugin.pages)) {
        const routeName = pathKey === 'index' ? `plugin-${plugin.id}-index` : `plugin-${plugin.id}-${pathKey}`

        if (router.hasRoute(routeName))
          router.removeRoute(routeName)
      }
    }
  }

  const removePluginStyles = (pluginId: string) => {
    const links = styleElementsByPlugin.get(pluginId)

    if (!links)
      return

    for (const link of links)
      link.remove()

    styleElementsByPlugin.delete(pluginId)
  }

  const removePluginTranslations = (pluginId: string) => {
    const locales = translationLocalesByPlugin.get(pluginId)

    if (!locales)
      return

    for (const [lang, original] of locales) {
      const currentMessages = i18n.global.getLocaleMessage(lang) as Record<string, unknown>
      const currentPlugins = currentMessages.plugins

      if (currentPlugins && typeof currentPlugins === 'object' && pluginId in currentPlugins) {
        const nextPlugins = { ...(currentPlugins as Record<string, unknown>) }

        if (original)
          nextPlugins[pluginId] = original
        else
          delete nextPlugins[pluginId]

        i18n.global.setLocaleMessage(lang, {
          ...currentMessages,
          plugins: nextPlugins,
        })
      }
    }

    translationLocalesByPlugin.delete(pluginId)
  }

  const removePluginEventListeners = (pluginId: string) => {
    const listeners = eventListenersByPlugin.get(pluginId)

    if (!listeners)
      return

    for (const { event, callback } of listeners)
      globalEventBus.off(event, callback)

    eventListenersByPlugin.delete(pluginId)
  }

  const removePluginRegistrations = (pluginId: string) => {
    for (let i = uiWidgets.length - 1; i >= 0; i--) {
      if (uiWidgets[i].pluginId === pluginId)
        uiWidgets.splice(i, 1)
    }

    for (const item of navItemsByPlugin.get(pluginId) ?? []) {
      const index = navItems.indexOf(item)

      if (index !== -1)
        navItems.splice(index, 1)
    }

    learning.remove(pluginId)
    navItemsByPlugin.delete(pluginId)
    removePluginEventListeners(pluginId)
    removePluginTranslations(pluginId)
    removePluginStyles(pluginId)
    clearPluginContext(pluginId)
  }

  const install = async (_app: App | null, router: Router, pluginInstances: InsightBookPlugin[]) => {
    for (const plugin of pluginInstances) {
      if (plugins.some(item => item.id === plugin.id) || installingPluginIds.has(plugin.id)) {
        console.warn(`[Plugin Manager] Plugin with ID "${plugin.id}" is already installed.`)
        continue
      }

      logPluginInfo(`[Plugin Manager] Activating plugin "${plugin.id}" (v${plugin.version})...`)

      const ctx: InsightBookPluginContext = {
        pluginId: plugin.id,
        learning: learning.forPlugin(plugin.id, router),
        notify: logPluginNotification,
        addNavigationItem: (item: PluginNavItem) => {
          const items = navItemsByPlugin.get(plugin.id) ?? []

          if (items.some(existing => existing.routeName === item.routeName))
            return

          navItems.push(item)
          items.push(item)
          navItemsByPlugin.set(plugin.id, items)
        },
        registerUIWidget: (
          position: UIPosition,
          id: string,
          component: Component,
          props?: Record<string, unknown>,
        ) => {
          registerUIWidget(
            plugin.id,
            position,
            id,
            component,
            props,
          )
        },
        unregisterUIWidget: id => unregisterUIWidget(plugin.id, id),
        events: createScopedEventBus(plugin.id),
        locale: i18n.global.locale.value,
        registerTranslations: (messages) => {
          const locales = translationLocalesByPlugin.get(plugin.id) ?? new Map<string, Record<string, unknown> | undefined>()

          for (const [lang, msgs] of Object.entries(messages)) {
            if (!locales.has(lang)) {
              const before = i18n.global.getLocaleMessage(lang) as { plugins?: Record<string, Record<string, unknown>> }
              const original = before.plugins?.[plugin.id]
              locales.set(lang, original && { ...original })
            }

            i18n.global.mergeLocaleMessage(lang, {
              plugins: {
                [plugin.id]: msgs as Record<string, unknown>,
              },
            })
          }

          translationLocalesByPlugin.set(plugin.id, locales)
        },
        api: createApiFacade(),
      }

      installingPluginIds.add(plugin.id)

      // Activate plugin safely
      try {
        addPluginRoutes(plugin, router)

        if (plugin.activate)
          await plugin.activate(ctx)

        plugins.push(plugin)

        if (
          router.currentRoute?.value
          && router.currentRoute.value.matched.length === 0
          && router.resolve(router.currentRoute.value.fullPath).matched.length > 0
        ) {
          void router.replace(router.currentRoute.value.fullPath).catch(() => {})
        }
      }
      catch (err) {
        console.error(`[Plugin Manager] Failed to activate plugin "${plugin.id}":`, err)
        removePluginRoutes(plugin, router)
        removePluginRegistrations(plugin.id)
      }
      finally {
        installingPluginIds.delete(plugin.id)
      }
    }
  }

  const uninstall = async (pluginId: string, router: Router) => {
    const index = plugins.findIndex(item => item.id === pluginId)
    remotePluginIds.delete(pluginId)

    if (index === -1) {
      console.warn(`[Plugin Manager] Plugin "${pluginId}" is not installed.`)

      return
    }

    const plugin = plugins[index]
    logPluginInfo(`[Plugin Manager] Deactivating plugin "${plugin.id}"...`)

    try {
      if (plugin.deactivate) {
        const ctx: InsightBookPluginContext = {
          pluginId: plugin.id,
          notify: logPluginNotification,
          addNavigationItem: () => { },
          registerUIWidget: () => { },
          unregisterUIWidget: () => { },
          events: createScopedEventBus(plugin.id),
          locale: i18n.global.locale.value,
          registerTranslations: () => { },
          api: createApiFacade(),
        }
        await plugin.deactivate(ctx)
      }
    }
    catch (err) {
      console.error(`[Plugin Manager] Error during deactivation of plugin "${pluginId}":`, err)
    }

    if (router.currentRoute?.value.name === `plugin-${pluginId}-index`)
      await router.replace('/')

    removePluginRegistrations(pluginId)
    removePluginRoutes(plugin, router)
    await removeCachedPlugin(pluginId)

    plugins.splice(index, 1)
    logPluginInfo(`[Plugin Manager] Plugin "${pluginId}" uninstalled.`)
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

  const loadRemotePlugin = async (manifestUrl: string, router: Router): Promise<InsightBookPlugin | null> => {
    const fetchedData = await fetchRemoteManifest(manifestUrl)

    if (!fetchedData)
      return null

    const { manifest, remoteEntryUrl } = fetchedData

    try {
      if (manifest.styleUrl && typeof document !== 'undefined') {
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

      ensureMfRuntime()

      const remoteName = toMfRemoteName(manifest.id)
      registerRemotes([{ name: remoteName, entry: remoteEntryUrl, type: 'module' }])

      const module = await loadRemote<{ default: InsightBookPlugin }>(`${remoteName}/Plugin`)

      if (!module || !module.default)
        throw new Error('Плагин не экспортирует default (InsightBookPlugin) из expose "./Plugin"')

      const plugin = module.default
      await install(null, router, [plugin])

      if (plugins.some(item => item.id === plugin.id))
        remotePluginIds.add(plugin.id)

      return plugin
    }
    catch (err) {
      removePluginStyles(manifest.id)
      console.error(`[Plugin Manager] Failed to load remote plugin via Module Federation from ${remoteEntryUrl}:`, err)

      return null
    }
  }

  const unloadRemotePlugins = async (router: Router): Promise<void> => {
    const ids = [...remotePluginIds]
    remotePluginIds.clear()

    for (const pluginId of ids) {
      try {
        await uninstall(pluginId, router)
      }
      catch (err) {
        console.warn(`[Plugin Manager] Failed to unload remote plugin "${pluginId}" on session reset:`, err)
      }
    }
  }

  return {
    install,
    uninstall,
    unloadRemotePlugins,
    loadRemotePlugin,
    getWidgets,
    registerUIWidget,
    unregisterUIWidget,
    plugins,
    navItems,
    uiWidgets,
    events: globalEventBus,
  }
}

export const pluginManager = usePluginManager()
