import type { InsightBookPlugin, InsightBookPluginEventBus } from '@injurka/insight-book-plugin-api'
import type { App } from 'vue'
import type { Router } from 'vue-router'
import type { createPluginRegistry } from '~/03.domain/plugin'

export interface PluginManager extends ReturnType<typeof createPluginRegistry> {
  install: (app: App | null, router: Router, pluginInstances: InsightBookPlugin[]) => Promise<void>
  uninstall: (pluginId: string, router: Router) => Promise<void>
  unloadRemotePlugins: (router: Router) => Promise<void>
  loadRemotePlugin: (manifestUrl: string, router: Router) => Promise<InsightBookPlugin | null>
  events: InsightBookPluginEventBus
}
