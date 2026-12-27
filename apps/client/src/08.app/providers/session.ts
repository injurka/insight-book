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

export function createSessionPlugins(router: Router, plugin: Pick<Repositories['plugin'], 'getMyPlugins'>) {
  let revision = 0
  let activating: Promise<void> | undefined
  let unloading = Promise.resolve()

  async function load(isCurrent: () => boolean) {
    const records = await plugin.getMyPlugins()
    await unloading

    if (!isCurrent() || !records.length)
      return

    const { pluginManager } = await import('../plugins/plugin-manager')

    for (const record of records) {
      if (!isCurrent())
        return

      if (!record.isEnabled || !record.manifestUrl || pluginManager.plugins.some(item => item.id === record.pluginId))
        continue

      await pluginManager.loadRemotePlugin(record.manifestUrl, router)
    }
  }

  return {
    activate() {
      if (!activating) {
        const isCurrent = captureQueryScope()
        const current = revision
        const task = load(() => current === revision && isCurrent()).finally(() => {
          if (activating === task)
            activating = undefined
        })
        activating = task
      }

      return activating
    },
    reset() {
      revision++
      activating = undefined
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
  const plugins = createSessionPlugins(router, repositories.plugin)

  app.provide(PLUGIN_HOST, {
    async loadRemotePlugin(url) {
      const { pluginManager } = await import('../plugins/plugin-manager')

      return pluginManager.loadRemotePlugin(url, router)
    },
    async uninstall(id) {
      const { pluginManager } = await import('../plugins/plugin-manager')
      await pluginManager.uninstall(id, router)
    },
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
