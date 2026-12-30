import type { Pinia } from 'pinia'
import type { App } from 'vue'
import type { Router } from 'vue-router'
import type { Repositories } from '~/03.domain/repositories'
import { offlineService } from '~/00.infrastructure/database/offline.service'
import { outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { PLUGIN_HOST } from '~/03.domain/plugin'
import { SESSION_EFFECTS } from '~/03.domain/session/session-effects'

async function unsubscribePush(pinia: Pinia, push: Repositories['push']) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window))
    return

  const { usePwaStore } = await import('~/03.domain/notifications')
  const store = usePwaStore(pinia)

  if (!store.isPushSubscribed)
    return

  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()

  if (subscription) {
    await subscription.unsubscribe()
    store.isPushSubscribed = false
    await push.unsubscribeWeb(subscription.endpoint)
  }
}

export function createSessionPlugins(router: Router, plugin: Pick<Repositories['plugin'], 'getMyPlugins'>, app?: App) {
  let revision = 0
  let activating: Promise<void> | undefined
  let pending: Map<string, string> | undefined
  let changes = new Set<string>()
  let overlapping: Set<string> | undefined
  let unloading = Promise.resolve()

  async function load(isCurrent: () => boolean) {
    // A snapshot taken during a settings write may still contain the previous flag.
    const changed = overlapping = new Set(changes)
    const records = await plugin.getMyPlugins().catch((error) => {
      if (isCurrent())
        console.warn('[Plugins] Failed to load installations:', error)

      return []
    })

    if (!isCurrent())
      return

    const enabled = new Map(records.filter(record => record.isEnabled && record.manifestUrl)
      .map(record => [record.pluginId, record.manifestUrl]))
    pending = enabled
    await unloading
    const { pluginManager } = await import('../plugins/plugin-manager')

    if (!isCurrent())
      return

    await pluginManager.unloadRemotePlugins(router, enabled, changed)

    for (const [id, url] of enabled) {
      if (!isCurrent())
        return

      if (changed.has(id) || changed.has(url) || pluginManager.plugins.some(item => item.id === id))
        continue

      await pluginManager.loadRemotePlugin(url, router, { app, expectedId: id })
    }
  }

  return {
    beginChange(key: string) {
      const current = changes
      current.add(key)
      overlapping?.add(key)

      return () => current.delete(key)
    },
    activate() {
      if (!activating) {
        const isCurrent = captureQueryScope()
        const current = revision
        const task = load(() => current === revision && isCurrent()).finally(() => {
          if (activating === task) {
            activating = undefined
            pending = undefined
            overlapping = undefined
          }
        })
        activating = task
      }

      return activating
    },
    async uninstall(id: string) {
      const isCurrent = captureQueryScope()
      pending?.delete(id)
      const { pluginManager } = await import('../plugins/plugin-manager')

      if (isCurrent())
        await pluginManager.uninstallRemotePlugin(id, router)
    },
    reset() {
      revision++
      activating = undefined
      pending = undefined
      changes = new Set()
      overlapping = undefined
      unloading = unloading.then(async () => {
        const { pluginManager } = await import('../plugins/plugin-manager')
        await pluginManager.unloadRemotePlugins(router)
      }).catch(error => console.warn('[Plugins] Failed to unload remote plugins:', error))
    },
  }
}

export function provideSession(
  app: App,
  pinia: Pinia,
  router: Router,
  repositories: Repositories,
) {
  const plugins = createSessionPlugins(router, repositories.plugin, app)

  app.provide(PLUGIN_HOST, {
    beginChange: plugins.beginChange,
    async loadRemotePlugin(url, expectedId) {
      const isCurrent = captureQueryScope()
      const { pluginManager } = await import('../plugins/plugin-manager')

      return isCurrent() ? pluginManager.loadRemotePlugin(url, router, { app, expectedId }) : null
    },
    uninstall: plugins.uninstall,
  })

  app.provide(SESSION_EFFECTS, {
    activate: plugins.activate,
    beforeLogout: () => unsubscribePush(pinia, repositories.push),
    clearMemory: () => offlineService.clearMemoryCache(),
    sync: () => outboxService.flush(),
    reset() {
      offlineService.clearMemoryCache()
      outboxService.resetRuntimeState()
      plugins.reset()
    },
  })
}
