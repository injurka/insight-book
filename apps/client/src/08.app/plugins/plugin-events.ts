import type { InsightBookPluginEventBus } from '@injurka/insight-book-plugin-api'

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

export function createPluginEvents() {
  const globalEventBus = new SimpleEventBus()
  const eventListenersByPlugin = new Map<string, Array<{ event: string, callback: (data: unknown) => void }>>()
  const createScopedEventBus = (pluginId: string, signal: AbortSignal): InsightBookPluginEventBus => ({
    on(event: string, callback: (data: unknown) => void) {
      if (signal.aborted)
        return

      globalEventBus.on(event, callback)
      const list = eventListenersByPlugin.get(pluginId) ?? []
      list.push({ event, callback })
      eventListenersByPlugin.set(pluginId, list)
    },
    off(event: string, callback: (data: unknown) => void) {
      if (signal.aborted)
        return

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
      if (!signal.aborted)
        globalEventBus.emit(event, data)
    },
  })

  const removePluginEventListeners = (pluginId: string) => {
    const listeners = eventListenersByPlugin.get(pluginId)

    if (!listeners)
      return

    for (const { event, callback } of listeners)
      globalEventBus.off(event, callback)

    eventListenersByPlugin.delete(pluginId)
  }

  return { globalEventBus, createScopedEventBus, removePluginEventListeners }
}
