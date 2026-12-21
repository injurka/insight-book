import type { InjectionKey } from 'vue'
import type { InsightBookPluginApiFacade, InsightBookPluginContext } from './types'

export * from './learning'
export * from './learning-record'
export * from './types'

export const PluginContextInjectionKey: InjectionKey<InsightBookPluginContext> = Symbol('InsightBookPluginContext')

const pluginContexts = new Map<string, InsightBookPluginContext>()
const pluginApis = new Map<string, InsightBookPluginApiFacade>()

/**
 * Устанавливает контекст плагина в изолированный реестр по pluginId.
 */
export function setPluginContext(ctx: InsightBookPluginContext, pluginId?: string): void {
  const resolvedId = pluginId ?? ctx.pluginId

  if (!resolvedId)
    throw new Error('[insight-book-plugin] pluginId is required in setPluginContext(ctx, pluginId).')

  pluginContexts.set(resolvedId, ctx)

  if (ctx.api)
    pluginApis.set(resolvedId, ctx.api)
}

/**
 * Удаляет контекст и API-фасад плагина из реестра (вызывается при uninstall/deactivate).
 */
export function clearPluginContext(pluginId: string): void {
  pluginContexts.delete(pluginId)
  pluginApis.delete(pluginId)
}

/**
 * Возвращает контекст конкретного плагина.
 */
export function getPluginContext(pluginId: string): InsightBookPluginContext | null {
  return pluginContexts.get(pluginId) ?? null
}

/**
 * Устанавливает API фасад плагина.
 */
export function setPluginApi(api: InsightBookPluginApiFacade, pluginId: string): void {
  pluginApis.set(pluginId, api)
}

/**
 * Возвращает API фасад конкретного плагина.
 */
export function getPluginApi(pluginId: string): InsightBookPluginApiFacade | null {
  return pluginApis.get(pluginId) ?? pluginContexts.get(pluginId)?.api ?? null
}

/**
 * Хук / геттер для получения API фасада в компонентах или логике плагина.
 * Выбрасывает ошибку, если API плагина ещё не был установлен.
 */
export function usePluginApi(pluginId: string): InsightBookPluginApiFacade {
  const api = getPluginApi(pluginId)

  if (!api)
    throw new Error(`[insight-book-plugin] Plugin API for plugin "${pluginId}" is not initialized. Ensure setPluginContext(ctx, pluginId) or setPluginApi(ctx.api, pluginId) was called in activate(ctx).`)

  return api
}

/**
 * Хук / геттер для получения контекста плагина.
 */
export function usePluginContext(pluginId: string): InsightBookPluginContext {
  const ctx = getPluginContext(pluginId)

  if (!ctx)
    throw new Error(`[insight-book-plugin] Plugin Context for plugin "${pluginId}" is not initialized. Ensure setPluginContext(ctx, pluginId) was called in activate(ctx).`)

  return ctx
}

/**
 * Создаёт изолированный scope-аксессор для конкретного плагина,
 * исключая коллизии при одновременной активации нескольких MFE-плагинов.
 */
export function createPluginContextScope(pluginId: string) {
  return {
    setContext: (ctx: InsightBookPluginContext) => setPluginContext(ctx, pluginId),
    clearContext: () => clearPluginContext(pluginId),
    getContext: () => getPluginContext(pluginId),
    getApi: () => getPluginApi(pluginId),
    useContext: () => usePluginContext(pluginId),
    useApi: () => usePluginApi(pluginId),
  }
}
