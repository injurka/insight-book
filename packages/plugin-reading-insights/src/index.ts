import type { InsightBookPlugin } from '@injurka/insight-book-plugin-api'
import { defineAsyncComponent } from 'vue'
import { messages } from './locales'
import { activateInsights, deactivateInsights } from './model/runtime'

const plugin: InsightBookPlugin = {
  id: 'reading-insights',
  name: 'Reading Insights',
  icon: 'mdi:chart-box-outline',
  version: '1.0.0',
  pages: { index: () => import('./pages/settings-page.vue') },
  activate(ctx) {
    if (!ctx.learning)
      throw new Error('Learning API required')

    activateInsights(ctx.learning)
    ctx.registerTranslations(messages)
    ctx.addNavigationItem({ title: plugin.name, titleKey: 'plugins.reading-insights.name', icon: plugin.icon, routeName: 'plugin-reading-insights-index' })
    const badge = defineAsyncComponent(() => import('./ui/chapter-badge.vue'))
    ctx.registerUIWidget('book-info:statistics', 'insights-profile', defineAsyncComponent(() => import('./ui/book-profile.vue')))
    ctx.registerUIWidget('reader:toc-item', 'insights-reader-toc', badge)
    ctx.registerUIWidget('reader:header-actions', 'insights-action', defineAsyncComponent(() => import('./ui/reader-action.vue')))
    ctx.registerUIWidget('reader:chapter-start', 'insights-practice', defineAsyncComponent(() => import('./ui/reader-practice.vue')))
  },
  deactivate(ctx) {
    deactivateInsights()

    for (const id of ['insights-profile', 'insights-reader-toc', 'insights-action', 'insights-practice'])
      ctx.unregisterUIWidget(id)
  },
}

export default plugin
