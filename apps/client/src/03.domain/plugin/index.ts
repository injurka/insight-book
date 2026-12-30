import type { InsightBookPlugin } from '@injurka/insight-book-plugin-api'
import type { InjectionKey } from 'vue'
import { inject } from 'vue'

export type { ManagedUIWidget, PluginNavItem } from './registry'
export { createPluginRegistry, pluginRegistry } from './registry'

export interface PluginHost {
  beginChange: (idOrManifestUrl: string) => () => void
  loadRemotePlugin: (manifestUrl: string, expectedId?: string) => Promise<InsightBookPlugin | null>
  uninstall: (id: string) => Promise<void>
}

export const PLUGIN_HOST: InjectionKey<PluginHost> = Symbol('PluginHost')

export function usePluginHost() {
  const host = inject(PLUGIN_HOST)

  if (!host)
    throw new Error('Missing plugin host')

  return host
}
