import type { InjectionKey } from 'vue'
import type { InsightBookPluginApiFacade, InsightBookPluginContext } from './types'

export * from './types'

export const PluginContextInjectionKey: InjectionKey<InsightBookPluginContext> = Symbol('InsightBookPluginContext')

const pluginContexts = new Map<string, InsightBookPluginContext>()
const pluginApis = new Map<string, InsightBookPluginApiFacade>()

let fallbackPluginContext: InsightBookPluginContext | null = null
let fallbackPluginApi: InsightBookPluginApiFacade | null = null

/**
 * Устанавливает контекст плагина в изолированный реестр по pluginId
 * (с обратной совместимостью для вызовов без pluginId).
 */
export function setPluginContext(ctx: InsightBookPluginContext, pluginId?: string): void {
  const resolvedId = pluginId ?? ctx.pluginId

  if (resolvedId) {
    pluginContexts.set(resolvedId, ctx)

    if (ctx.api)
      pluginApis.set(resolvedId, ctx.api)
  }

  fallbackPluginContext = ctx

  if (ctx.api)
    fallbackPluginApi = ctx.api
}

/**
 * Удаляет контекст и API-фасад плагина из реестра (вызывается при uninstall/deactivate).
 */
export function clearPluginContext(pluginId: string): void {
  const removedContext = pluginContexts.get(pluginId)
  const removedApi = pluginApis.get(pluginId)

  pluginContexts.delete(pluginId)
  pluginApis.delete(pluginId)

  if (removedContext && fallbackPluginContext === removedContext) {
    const remaining = [...pluginContexts.values()]
    fallbackPluginContext = remaining.length > 0 ? remaining[remaining.length - 1] : null
  }

  if (removedApi && fallbackPluginApi === removedApi) {
    const remainingApis = [...pluginApis.values()]
    fallbackPluginApi = remainingApis.length > 0 ? remainingApis[remainingApis.length - 1] : null
  }
}

/**
 * Возвращает контекст конкретного плагина (или последний активный, если pluginId не указан).
 */
export function getPluginContext(pluginId?: string): InsightBookPluginContext | null {
  if (pluginId)
    return pluginContexts.get(pluginId) ?? null

  return fallbackPluginContext
}

/**
 * Устанавливает API фасад плагина.
 */
export function setPluginApi(api: InsightBookPluginApiFacade, pluginId?: string): void {
  if (pluginId)
    pluginApis.set(pluginId, api)

  fallbackPluginApi = api
}

/**
 * Возвращает API фасад конкретного плагина (или последний активный, если pluginId не указан).
 */
export function getPluginApi(pluginId?: string): InsightBookPluginApiFacade | null {
  if (pluginId)
    return pluginApis.get(pluginId) ?? pluginContexts.get(pluginId)?.api ?? null

  return fallbackPluginApi ?? fallbackPluginContext?.api ?? null
}

/**
 * Хук / геттер для получения API фасада в компонентах или логике плагина.
 * Выбрасывает ошибку, если API плагина ещё не был установлен.
 */
export function usePluginApi(pluginId?: string): InsightBookPluginApiFacade {
  const api = getPluginApi(pluginId)

  if (!api) {
    const scopeHint = pluginId ? ` for plugin "${pluginId}"` : ''
    throw new Error(`[insight-book-plugin] Plugin API${scopeHint} is not initialized. Ensure setPluginContext(ctx) or setPluginApi(ctx.api) was called in activate(ctx).`)
  }

  return api
}

/**
 * Хук / геттер для получения контекста плагина.
 */
export function usePluginContext(pluginId?: string): InsightBookPluginContext {
  const ctx = getPluginContext(pluginId)

  if (!ctx) {
    const scopeHint = pluginId ? ` for plugin "${pluginId}"` : ''
    throw new Error(`[insight-book-plugin] Plugin Context${scopeHint} is not initialized. Ensure setPluginContext(ctx) was called in activate(ctx).`)
  }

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
