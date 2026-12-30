import type { InsightBookPlugin, InsightBookPluginContext, UIPosition } from '@injurka/insight-book-plugin-api'
import type { App, Component } from 'vue'
import type { Router } from 'vue-router'
import type { PluginManager } from './plugin-manager.types'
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
  const installingPluginIds = new Set<string>()
  const remotePlugins = new Map<string, string>()
  const contexts = new WeakMap<InsightBookPlugin, InsightBookPluginContext>()
  const { loadRemotePlugin, removePluginStyles, cancelPending } = createRemoteLoader({
    plugins,
    install,
    uninstall: (id, router) => uninstall(id, router, false),
  }, remotePlugins)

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

    learning.remove(pluginId)
    navItemsByPlugin.delete(pluginId)
    removePluginEventListeners(pluginId)
    removePluginTranslations(pluginId)
    removePluginStyles(pluginId)
    clearPluginContext(pluginId)
  }

  async function deactivate(plugin: InsightBookPlugin) {
    const ctx = contexts.get(plugin)
    contexts.delete(plugin)

    try {
      if (ctx)
        await plugin.deactivate?.(ctx)
    }
    catch (err) {
      console.error(`[Plugin Manager] Error during deactivation of plugin "${plugin.id}":`, err)
    }
  }

  async function install(app: App | null, router: Router, pluginInstances: InsightBookPlugin[]) {
    for (const plugin of pluginInstances) {
      if (plugins.some(item => item.id === plugin.id) || installingPluginIds.has(plugin.id)) {
        console.warn(`[Plugin Manager] Plugin with ID "${plugin.id}" is already installed.`)
        continue
      }

      logPluginInfo(`[Plugin Manager] Activating plugin "${plugin.id}" (v${plugin.version})...`)

      const dependencies = () => ({ learning: learning.forPlugin(plugin.id, router), api: createApiFacade() })
      const ctx: InsightBookPluginContext = {
        pluginId: plugin.id,
        ...app ? app.runWithContext(dependencies) : dependencies(),
        textAnalysis,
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
      }

      installingPluginIds.add(plugin.id)
      contexts.set(plugin, ctx)

      // Activate plugin safely
      try {
        if (plugin.activate)
          await plugin.activate(ctx)

        addPluginRoutes(plugin, router)
        plugins.push(plugin)

        const { matched, fullPath } = router.currentRoute.value

        if (!matched.length && router.resolve(fullPath).matched.length)
          void router.replace(fullPath).catch(() => {})
      }
      catch (err) {
        console.error(`[Plugin Manager] Failed to activate plugin "${plugin.id}":`, err)
        await deactivate(plugin)
        removePluginRoutes(plugin, router)
        removePluginRegistrations(plugin.id)
      }
      finally {
        installingPluginIds.delete(plugin.id)
      }
    }
  }

  async function uninstall(pluginId: string, router: Router, clearCache = true) {
    const isCurrent = captureQueryScope()
    const index = plugins.findIndex(item => item.id === pluginId)
    remotePlugins.delete(pluginId)

    if (index === -1) {
      console.warn(`[Plugin Manager] Plugin "${pluginId}" is not installed.`)

      return
    }

    const plugin = plugins[index]
    logPluginInfo(`[Plugin Manager] Deactivating plugin "${plugin.id}"...`)

    await deactivate(plugin)

    if (Object.keys(plugin.pages ?? {}).some(page => router.currentRoute?.value.name === `plugin-${pluginId}-${page}`))
      await router.replace('/').catch(error => console.warn('[Plugin Manager] Failed to leave plugin page', error))

    removePluginRegistrations(pluginId)
    removePluginRoutes(plugin, router)
    // Deactivation is asynchronous. A different plugin may already have left the list.
    const currentIndex = plugins.indexOf(plugin)

    if (currentIndex !== -1)
      plugins.splice(currentIndex, 1)

    if (clearCache && isCurrent())
      await removeCachedPlugin(pluginId)

    logPluginInfo(`[Plugin Manager] Plugin "${pluginId}" uninstalled.`)
  }

  const unloadRemotePlugins = async (router: Router, enabled?: ReadonlyMap<string, string>): Promise<void> => {
    for (const [pluginId, url] of [...remotePlugins]) {
      if (enabled?.get(pluginId) === url)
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
    unloadRemotePlugins,
    loadRemotePlugin,
    ...registry,
    events: globalEventBus,
  }
}

export const pluginManager = usePluginManager(pluginRegistry)
