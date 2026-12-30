import type { LearningApi, LearningProgress, LearningProvider } from '@injurka/insight-book-plugin-api'
import type { Router } from 'vue-router'
import type { PagePayload } from '~/01.shared/types/models'
import { getActivePinia } from 'pinia'
import { defineAsyncComponent, shallowReactive } from 'vue'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { learningScope } from '~/03.domain/learning'
import { useNetworkStore } from '~/03.domain/network'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'

const quoteDialog = defineAsyncComponent(() => import('~/04.features/quote-practice').then(m => m.QuotePractice))
const reviewDialog = defineAsyncComponent(() => import('~/05.modules/srs-training/dialog'))

function findContext(payload: PagePayload, forms: string[]) {
  const template = document.createElement('template')
  template.innerHTML = payload.content
  const targets = new Set(forms.map(form => form.normalize('NFKC').toLowerCase()))

  for (const token of template.content.querySelectorAll('.word[data-word]')) {
    const value = decodeURIComponent(token.getAttribute('data-word')!).normalize('NFKC').replaceAll('’', '\'').toLowerCase()

    if (targets.has(value))
      return decodeURIComponent(token.closest('[data-raw-sent]')?.getAttribute('data-raw-sent') ?? '')
  }

  return payload.ocrBlocks?.find(block => forms.some(form => block.text.toLowerCase().includes(form)))?.text ?? ''
}

function isMissingWord(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 404
}

export function createLearningHub() {
  const providers = shallowReactive(new Map<string, LearningProvider>())
  const listeners = new Map<string, Set<(event: LearningProgress) => void>>()

  function forPlugin(id: string, router: Router, lifetime?: AbortSignal): LearningApi {
    const pinia = getActivePinia()
    const { learning: repo, analysis, book: books, dictionary } = useRepos()

    return {
      scope: learningScope,
      offline: () => useNetworkStore(pinia).effectiveOffline,
      registerProvider(provider) {
        if (!lifetime?.aborted)
          providers.set(id, provider)
      },
      providers: () => providers,
      onProgress(listener) {
        if (lifetime?.aborted)
          return () => {}

        const collection = listeners.get(id) ?? new Set()
        collection.add(listener)
        listeners.set(id, collection)

        return () => collection.delete(listener)
      },
      report(task, language, item) {
        if (lifetime?.aborted)
          return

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
      async translateWord(book, word, signal) {
        const result = useNetworkStore(pinia).effectiveOffline
          ? await analysis.getLocalAnalysis(word, book.language)
          : await analysis.analyze(
              book.id,
              word,
              book.language,
              undefined,
              signal,
              'word',
            )

        return result?.translation?.trim() ?? ''
      },
      async wordContext(
        book,
        page,
        forms,
        signal,
      ) {
        const payload = await books.getPage(
          book.id,
          page,
          !useNetworkStore(pinia).effectiveOffline,
          { signal },
        )

        return payload ? findContext(payload, forms) : ''
      },
      async addStudyWord(
        book,
        word,
        translation,
        context,
      ) {
        const language = book.language.split('-')[0].toLowerCase()
        const scope = learningScope()

        if (!scope || !translation.trim() || language === useGlobalSettingsStore(pinia).appLanguage)
          throw new Error('Invalid study card')

        try {
          const existing = await dictionary.get(word, language)

          return existing.translation || translation
        }
        catch (error) {
          if (!isMissingWord(error))
            throw error
        }

        if (scope !== learningScope())
          throw new Error('Learning account changed')

        await dictionary.upsert({
          word,
          language,
          translation,
          ...(context && { contextSentence: context, contextBookId: book.id }),
        })

        return translation
      },
      async lookup(word, element) {
        const { useAnalysisStore } = await import('~/03.domain/analysis')
        await useAnalysisStore(pinia).lookupStandaloneWord(word, 'x', element)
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
