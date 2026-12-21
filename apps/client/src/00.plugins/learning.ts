import type { LearningApi, LearningProgress, LearningProvider } from '@injurka/insight-book-plugin-api'
import type { Router } from 'vue-router'
import { defineAsyncComponent, shallowReactive } from 'vue'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { learningRepository, learningScope } from '~/01.shared/repositories/learning.repository'
import { useNetworkStore } from '~/01.shared/store/network.store'

const quoteDialog = defineAsyncComponent(() => import('~/04.features/quote-practice').then(m => m.QuotePractice))
const reviewDialog = defineAsyncComponent(() => import('~/05.modules/srs-training/ui/dialog/srs-training-dialog.vue'))

export function createLearningHub() {
  const providers = shallowReactive(new Map<string, LearningProvider>())
  const listeners = new Map<string, Set<(event: LearningProgress) => void>>()

  function forPlugin(id: string, router: Router): LearningApi {
    const repo = learningRepository

    return {
      scope: learningScope,
      offline: () => useNetworkStore().effectiveOffline,
      registerProvider: provider => providers.set(id, provider),
      providers: () => providers,
      onProgress(listener) {
        const collection = listeners.get(id) ?? new Set()
        collection.add(listener)
        listeners.set(id, collection)

        return () => collection.delete(listener)
      },
      report(task, language, item) {
        for (const collection of listeners.values()) {
          for (const listener of collection) {
            try {
              listener({ provider: id, task, language, item })
            }
            catch (error) {
              console.warn('Learning progress listener failed', error)
            }
          }
        }
      },
      books: repo.books,
      book: repo.book,
      canRead: repo.canRead,
      vocabulary: repo.vocabulary,
      feed: repo.feed,
      load: signal => repo.load(id, signal),
      save: (doc, signal) => repo.save(id, doc, signal),
      async openPlugin(query) {
        await router.push({ name: `plugin-${id}-index`, query })
      },
      async openReader(bookId, page) {
        await router.push({ path: AppRoutePaths.Reader, query: { bookId, page } })
      },
      async openBook(bookId, chapter, limit) {
        await router.push({ path: AppRoutePaths.Book.Info(bookId), query: { prepare: chapter, limit } })
      },
      reviewDialog,
      quoteDialog,
      async lookup(word, element) {
        const { useAnalysisStore } = await import('~/01.shared/store/analysis/analysis.store')
        await useAnalysisStore().lookupStandaloneWord(word, 'x', element)
      },
    }
  }

  return {
    forPlugin,
    remove(id: string) {
      providers.delete(id)
      listeners.delete(id)
    },
  }
}
