import type { InsightBookPlugin } from '@injurka/insight-book-plugin-api'
import { normalizeAppLanguage } from '~/01.shared/lib/app-language'

interface BuiltInPluginContext {
  appLanguage: string
}

interface BuiltInPlugin {
  id: string
  icon: string
  load: () => Promise<{ default: InsightBookPlugin }>
  defaultEnabled?: (context: BuiltInPluginContext) => boolean
}

interface BuiltInPluginSettings extends BuiltInPluginContext {
  builtInPluginOverrides: Record<string, boolean>
}

export const builtInPlugins: readonly BuiltInPlugin[] = [
  {
    id: 'today',
    icon: 'mdi:calendar-today',
    load: () => import('@injurka/insight-book-plugin-today'),
    defaultEnabled: () => false,
  },
  {
    id: 'reading-insights',
    icon: 'mdi:chart-box-outline',
    load: () => import('@injurka/insight-book-plugin-reading-insights'),
    defaultEnabled: () => false,
  },
  {
    id: 'grammar-rules',
    icon: 'mdi:school-outline',
    load: () => import('@injurka/insight-book-plugin-grammar-rules'),
  },
  {
    id: 'dialogue-trainer',
    icon: 'mdi:account-voice',
    load: () => import('@injurka/insight-book-plugin-dialogue-trainer'),
  },
  {
    id: 'chinese-analyzer',
    icon: 'mdi:ideogram-cjk-variant',
    load: () => import('@injurka/insight-book-plugin-chinese-analyzer'),
    defaultEnabled: ({ appLanguage }) => appLanguage !== 'zh',
  },
  {
    id: 'russian-analyzer',
    icon: 'mdi:alphabet-cyrillic',
    load: () => import('@injurka/insight-book-plugin-russian-analyzer'),
    defaultEnabled: ({ appLanguage }) => appLanguage !== 'ru',
  },
]

export function isBuiltInPluginEnabled(plugin: BuiltInPlugin, settings: BuiltInPluginSettings): boolean {
  const override = settings.builtInPluginOverrides[plugin.id]

  if (typeof override === 'boolean')
    return override

  const appLanguage = normalizeAppLanguage(settings.appLanguage) ?? settings.appLanguage

  return plugin.defaultEnabled?.({ appLanguage }) ?? true
}
