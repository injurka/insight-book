import type { PluginTextAnalysis } from '@injurka/insight-book-plugin-api'
import { defineAsyncComponent } from 'vue'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useTextSelection } from '~/04.features/analysis'

export const textAnalysis: PluginTextAnalysis = {
  overlay: defineAsyncComponent(() => import('./text-analysis-overlay.vue')),
  useSelection(language) {
    const analysis = useAnalysisStore()
    const handlers = useTextSelection({
      suppressClickAfterLongPress: true,
      getSource: () => ({ bookId: 0, language: language() }),
    })

    return {
      ...handlers,
      isActiveToken: (sentence, token) => analysis.activeTokenId === `${sentence}-${token}`,
    }
  },
}
