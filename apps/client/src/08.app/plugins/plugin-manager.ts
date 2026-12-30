import type { InsightBookPlugin, InsightBookPluginContext, UIPosition } from '@injurka/insight-book-plugin-api'
import type { App, Component } from 'vue'
import type { Router } from 'vue-router'
import type { PluginManager } from './plugin-manager.types'
import type { RemoteActivation } from './remote-plugins'
import type { PluginNavItem } from '~/03.domain/plugin'
import { clearPluginContext } from '@injurka/insight-book-plugin-api'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { i18n } from '~/01.shared/locales/i18n'
import { createPluginRegistry, pluginRegistry } from '~/03.domain/plugin'
import { removeCachedPlugin } from '~/03.domain/plugin/storage'
import { createLearningHub } from './learning'
import { createApiFacade } from './plugin-api'
import { createPluginEvents } from './plugin-events'
import { addPluginRoutes, removePluginRoutes } from './plugin-routes'
import { createRemoteLoader } from './remote-plugins'
import { textAnalysis } from './text-analysis'

// eslint-disable-next-line no-console -- plugin lifecycle messages are informational
const logPluginInfo = console.info.bind(console)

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

interface Installation {
  plugin: InsightBookPlugin
  context: InsightBookPluginContext
  lifetime: AbortController
  stopping?: Promise<void>
}

async function runActivation({ plugin, context, lifetime }: Installation) {
  const { signal } = lifetime
  const pending = plugin.activate?.(context)

  if (!pending)
    return

  // An extension may still be waiting on its own I/O when the session ends.
  let cancel!: () => void
  const cancelled = new Promise<void>((resolve) => {
    cancel = resolve
  })
  signal.addEventListener('abort', cancel, { once: true })

  try {
    await Promise.race([pending, cancelled])
  }
  finally {
    signal.removeEventListener('abort', cancel)
  }
}

export function usePluginManager(registry = createPluginRegistry()): PluginManager {
  const {
    plugins,
    navItems,
    uiWidgets,
    registerUIWidget,
    unregisterUIWidget,
  } = registry
  const { globalEventBus, createScopedEventBus, removePluginEventListeners } = createPluginEvents()
  const learning = createLearningHub()
  const navItemsByPlugin = new Map<string, PluginNavItem[]>()
  const translationLocalesByPlugin = new Map<string, Map<string, Record<string, unknown> | undefined>>()
  const installations = new Map<string, Installation>()
  const remotePlugins = new Map<string, string>()
  const { loadRemotePlugin, removePluginStyles, cancelPending } = createRemoteLoader(plugins, remotePlugins, activate)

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

    navItemsByPlugin.delete(pluginId)
    removePluginTranslations(pluginId)
    removePluginStyles(pluginId)
    clearPluginContext(pluginId)
  }

  function createContext(
    app: App | null,
    router: Router,
    plugin: InsightBookPlugin,
    signal: AbortSignal,
  ): InsightBookPluginContext {
    const dependencies = () => ({ learning: learning.forPlugin(plugin.id, router, signal), api: createApiFacade() })

    return {
      pluginId: plugin.id,
      ...app ? app.runWithContext(dependencies) : dependencies(),
      textAnalysis,
      notify(message, type) {
        if (!signal.aborted)
          logPluginNotification(message, type)
      },
      addNavigationItem: (item: PluginNavItem) => {
        if (signal.aborted)
          return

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
        if (signal.aborted)
          return

        registerUIWidget(
          plugin.id,
          position,
          id,
          component,
          props,
        )
      },
      unregisterUIWidget(id) {
        if (!signal.aborted)
          unregisterUIWidget(plugin.id, id)
      },
      events: createScopedEventBus(plugin.id, signal),
      locale: i18n.global.locale.value,
      registerTranslations: (messages) => {
        if (signal.aborted)
          return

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
    }
  }

  async function install(app: App | null, router: Router, pluginInstances: InsightBookPlugin[]) {
    for (const plugin of pluginInstances)
      await activate(app, router, plugin)
  }

  function publish(plugin: InsightBookPlugin, router: Router) {
    addPluginRoutes(plugin, router)
    plugins.push(plugin)

    const { matched, fullPath } = router.currentRoute.value

    if (!matched.length && router.resolve(fullPath).matched.length)
      void router.replace(fullPath).catch(() => {})
  }

  async function activate(
    app: App | null,
    router: Router,
    plugin: InsightBookPlugin,
    remote?: RemoteActivation,
  ) {
    if (installations.has(plugin.id)) {
      console.warn(`[Plugin Manager] Plugin with ID "${plugin.id}" is already installed.`)

      return false
    }

    logPluginInfo(`[Plugin Manager] Activating plugin "${plugin.id}" (v${plugin.version})...`)
    const lifetime = new AbortController()
    const context = createContext(
      app,
      router,
      plugin,
      lifetime.signal,
    )
    // The host must be able to revoke registrations before async activate() settles.
    const installation = { plugin, context, lifetime }
    installations.set(plugin.id, installation)

    if (remote)
      remotePlugins.set(plugin.id, remote.url)

    try {
      await runActivation(installation)

      if (lifetime.signal.aborted)
        return false

      if (remote && !remote.isCurrent()) {
        await uninstall(plugin.id, router, false)

        return false
      }

      publish(plugin, router)

      return true
    }
    catch (err) {
      if (!lifetime.signal.aborted) {
        console.error(`[Plugin Manager] Failed to activate plugin "${plugin.id}":`, err)
        await uninstall(plugin.id, router, false)
      }

      return false
    }
  }

  async function uninstall(pluginId: string, router: Router, clearCache = true) {
    const installation = installations.get(pluginId)

    if (!installation) {
      console.warn(`[Plugin Manager] Plugin "${pluginId}" is not installed.`)

      return
    }

    installation.stopping ??= stop(installation, router, clearCache)

    return installation.stopping
  }

  async function stop({ plugin, context, lifetime }: Installation, router: Router, clearCache: boolean) {
    const isCurrent = captureQueryScope()
    const pluginId = plugin.id
    lifetime.abort()
    removePluginEventListeners(pluginId)
    learning.remove(pluginId)
    logPluginInfo(`[Plugin Manager] Deactivating plugin "${pluginId}"...`)

    try {
      await plugin.deactivate?.(context)
    }
    catch (err) {
      console.error(`[Plugin Manager] Error during deactivation of plugin "${pluginId}":`, err)
    }

    if (Object.keys(plugin.pages ?? {}).some(page => router.currentRoute?.value.name === `plugin-${pluginId}-${page}`))
      await router.replace('/').catch(error => console.warn('[Plugin Manager] Failed to leave plugin page', error))

    removePluginRegistrations(pluginId)
    remotePlugins.delete(pluginId)
    installations.delete(pluginId)
    removePluginRoutes(plugin, router)
    // Deactivation is asynchronous. A different plugin may already have left the list.
    const currentIndex = plugins.indexOf(plugin)

    if (currentIndex !== -1)
      plugins.splice(currentIndex, 1)

    if (clearCache && isCurrent())
      await removeCachedPlugin(pluginId)

    logPluginInfo(`[Plugin Manager] Plugin "${pluginId}" uninstalled.`)
  }

  const unloadRemotePlugins = async (router: Router, enabled?: ReadonlyMap<string, string>, changed?: ReadonlySet<string>): Promise<void> => {
    if (!enabled)
      cancelPending()

    for (const [pluginId, url] of [...remotePlugins]) {
      if (enabled?.get(pluginId) === url || changed?.has(pluginId) || changed?.has(url))
        continue

      try {
        await uninstall(pluginId, router, false)
      }
      catch (err) {
        console.warn(`[Plugin Manager] Failed to unload remote plugin "${pluginId}" on session reset:`, err)
      }
    }
  }

  return {
    install,
    uninstall,
    async uninstallRemotePlugin(id, router) {
      cancelPending(id)

      if (remotePlugins.has(id))
        await uninstall(id, router)
    },
    isRemote: id => remotePlugins.has(id),
    unloadRemotePlugins,
    loadRemotePlugin,
    ...registry,
    events: globalEventBus,
  }
}

export const pluginManager = usePluginManager(pluginRegistry)
