import type { InsightBookPlugin } from '@injurka/insight-book-plugin-api'
import type { AsyncComponentLoader, Component } from 'vue'
import type { RouteComponent, Router } from 'vue-router'
import { KitErrorBoundary } from '@injurka/insight-book-ui-kit'
import { defineAsyncComponent, defineComponent, h, markRaw } from 'vue'
import { scopedQueryKey } from '~/01.shared/lib/query-keys'

function isPluginPageLoader(page: Component): page is AsyncComponentLoader {
  // Match Vue Router's distinction between lazy loaders and functional route components.
  return typeof page === 'function' && !('displayName' in page || 'props' in page || '__vccOpts' in page)
}

function createProtectedPluginRouteComponent(pluginName: string, pageComponent: Component): RouteComponent {
  const rawPage = markRaw(isPluginPageLoader(pageComponent)
    ? defineAsyncComponent(async () => {
        const page = await pageComponent()

        return 'default' in page ? page.default : page
      })
    : pageComponent)

  return defineComponent({
    name: `PluginRouteBoundary_${pluginName.replace(/\W+/g, '_')}`,
    setup(_, { attrs, slots }) {
      return () => h(KitErrorBoundary, {
        key: String(scopedQueryKey([])[0]),
        label: pluginName,
        fallbackMessage: 'Plugin page encountered an unexpected error',
      }, {
        default: () => h(rawPage, attrs, slots),
      })
    },
  })
}

export function addPluginRoutes(plugin: InsightBookPlugin, router: Router) {
  if (plugin.pages) {
    for (const [pathKey, component] of Object.entries(plugin.pages)) {
      const routePath = pathKey === 'index' ? `/plugin/${plugin.id}` : `/plugin/${plugin.id}/${pathKey}`
      const routeName = pathKey === 'index' ? `plugin-${plugin.id}-index` : `plugin-${plugin.id}-${pathKey}`

      router.addRoute({
        path: routePath,
        name: routeName,
        component: createProtectedPluginRouteComponent(plugin.name, component),
        meta: {
          layout: plugin.immersive ? 'immersive' : 'default',
          orientation: plugin.orientation ?? null,
          title: plugin.name,
          titleKey: `plugins.${plugin.id}.navItemTitle`,
        },
      })
    }
  }
}

export function removePluginRoutes(plugin: InsightBookPlugin, router: Router) {
  if (plugin.pages) {
    for (const pathKey of Object.keys(plugin.pages)) {
      const routeName = pathKey === 'index' ? `plugin-${plugin.id}-index` : `plugin-${plugin.id}-${pathKey}`

      if (router.hasRoute(routeName))
        router.removeRoute(routeName)
    }
  }
}
