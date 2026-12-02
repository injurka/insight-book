import type { InsightBookPlugin, InsightBookPluginContext } from '@injurka/insight-book-plugin-api'
import { defineAsyncComponent } from 'vue'
import { useScrollStudyStore } from './modules/scroll-study/model/scroll-study.store'
import { registerScrollStudyIcons } from './shared/icons'
import en from './shared/locales/en'
import ru from './shared/locales/ru'
import zh from './shared/locales/zh'
import '../../../apps/client/public/fonts/split/regular/result-critical.css'
import '../../../apps/client/public/fonts/split/medium/result-critical.css'
import '../../../apps/client/public/fonts/split/semibold/result-critical.css'

const TrainingModeWidget = defineAsyncComponent(() => import('./modules/scroll-study/ui/partials/training-mode-widget.vue'))

const plugin: InsightBookPlugin = {
  id: 'scroll-study',
  name: 'Изучение свитков',
  version: '1.0.0',
  description: 'Магическое исследование свитков и иероглифов на шестиугольной доске в стиле ThaumCraft.',
  icon: 'mdi:scroll-text-outline',

  pages: {
    index: () => import('./pages/scroll-study-page.vue'),
  },

  // Страницы игры рендерятся полноэкранно: без хрома приложения,
  // edge-to-edge фон, скрытые системные панели на Android.
  immersive: true,

  // На мобильных игра открывается только в горизонтальной ориентации.
  orientation: 'landscape',

  activate(ctx: InsightBookPluginContext) {
    // Иконки интерфейса регистрируются локально — без похода в api.iconify.design.
    registerScrollStudyIcons()

    ctx.registerTranslations({ ru, en, zh })

    const locales = { ru, en, zh } as const
    const t = locales[ctx.locale as keyof typeof locales] ?? en

    const scrollStore = useScrollStudyStore()
    scrollStore.setApiFacade(ctx.api)

    ctx.addNavigationItem({
      title: 'Изучение свитков',
      titleKey: 'plugins.scroll-study.navItemTitle',
      icon: 'mdi:scroll-text-outline',
      routeName: 'plugin-scroll-study-index',
    })

    ctx.registerUIWidget('dictionary:training-modes', 'scroll-study-mode', TrainingModeWidget)

    ctx.notify(t.notifyActivated, 'success')
  },

  deactivate(ctx: InsightBookPluginContext) {
    const locales = { ru, en, zh } as const
    const t = locales[ctx.locale as keyof typeof locales] ?? en

    ctx.unregisterUIWidget('scroll-study-mode')
    ctx.notify(t.notifyDeactivated, 'info')
  },
}

export default plugin
