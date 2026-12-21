import type { InsightBookPlugin } from '@injurka/insight-book-plugin-api'
import { defineAsyncComponent } from 'vue'
import { messages } from './locales'
import { activateToday, deactivateToday } from './model/runtime'

const plugin: InsightBookPlugin = {
  id: 'today',
  name: 'Today',
  icon: 'mdi:calendar-today',
  version: '1.0.0',
  pages: { index: () => import('./pages/today-page.vue') },
  activate(ctx) {
    if (!ctx.learning)
      throw new Error('Learning API required')

    activateToday(ctx.learning, ctx)
    ctx.registerTranslations(messages)
    ctx.addNavigationItem({ title: plugin.name, titleKey: 'plugins.today.name', icon: plugin.icon, routeName: 'plugin-today-index' })
    ctx.registerUIWidget('library:summary', 'today-summary', defineAsyncComponent(() => import('./ui/summary-card.vue')))
    ctx.registerUIWidget('reader:chapter-start', 'today-reading', defineAsyncComponent(() => import('./ui/reading-task.vue')))
  },
  deactivate(ctx) {
    deactivateToday()
    ctx.unregisterUIWidget('today-summary')
    ctx.unregisterUIWidget('today-reading')
  },
}

export default plugin
