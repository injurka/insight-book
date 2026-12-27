import type { InsightBookPlugin, PluginUIWidget, UIPosition } from '@injurka/insight-book-plugin-api'
import type { Component } from 'vue'
import { markRaw, shallowReactive } from 'vue'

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

export function createPluginRegistry() {
  const plugins = shallowReactive<InsightBookPlugin[]>([])
  const navItems = shallowReactive<PluginNavItem[]>([])
  const uiWidgets = shallowReactive<ManagedUIWidget[]>([])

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

  return {
    plugins,
    navItems,
    uiWidgets,
    getWidgets,
    registerUIWidget,
    unregisterUIWidget,
  }
}

export const pluginRegistry = createPluginRegistry()
