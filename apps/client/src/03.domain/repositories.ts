import type { Pinia } from 'pinia'
import type { App, InjectionKey } from 'vue'
import type { IActivityRepository } from '~/03.domain/activity/contract'
import type { IAnalysisRepository } from '~/03.domain/analysis/contract'
import type { IBookRepository } from '~/03.domain/book/contract'
import type { IDictionaryRepository } from '~/03.domain/dictionary/contract'
import type { IHighlightsRepository } from '~/03.domain/highlight/contract'
import type { ILearningRepository } from '~/03.domain/learning/contract'
import type { IPushRepository } from '~/03.domain/notifications/contract'
import type { ICatalogPluginRepository, IPluginRepository } from '~/03.domain/plugin/contract'
import type { IQuizRepository } from '~/03.domain/quiz/contract'
import type { IAuthRepository } from '~/03.domain/session/contract'
import type { IStorageRepository } from '~/03.domain/storage/contract'
import type { ISubscriptionRepository } from '~/03.domain/subscription/contract'
import { getActivePinia } from 'pinia'
import { hasInjectionContext, inject } from 'vue'

export interface Repositories {
  activity: IActivityRepository
  analysis: IAnalysisRepository
  auth: IAuthRepository
  book: IBookRepository
  catalogPlugin: ICatalogPluginRepository
  dictionary: IDictionaryRepository
  learning: ILearningRepository
  highlights: IHighlightsRepository
  plugin: IPluginRepository
  push: IPushRepository
  quiz: IQuizRepository
  storage: IStorageRepository
  subscription: ISubscriptionRepository
}

export const REPOS_INJECTION_KEY: InjectionKey<Repositories> = Symbol('Repositories')

// Actions and native callbacks may run outside a component's injection context.
// Keep the fallback scoped to the owning application, including in tests.
const repositoriesByPinia = new WeakMap<Pinia, Repositories>()

export function provideRepositories(app: App, pinia: Pinia, repositories: Repositories) {
  app.provide(REPOS_INJECTION_KEY, repositories)
  repositoriesByPinia.set(pinia, repositories)
  app.onUnmount(() => repositoriesByPinia.delete(pinia))
}

export function useRepos(): Repositories {
  const injected = hasInjectionContext() && inject(REPOS_INJECTION_KEY, null)

  if (injected)
    return injected

  const pinia = getActivePinia()
  const repositories = pinia && repositoriesByPinia.get(pinia)

  if (!repositories)
    throw new Error('Register repositories on the application before using a store')

  return repositories
}
