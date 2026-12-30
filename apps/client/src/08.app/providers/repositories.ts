import type { Repositories } from '~/03.domain/repositories'
import { activityRepository } from '~/03.domain/activity/api'
import { analysisRepository } from '~/03.domain/analysis/api'
import { createBookRepository } from '~/03.domain/book/api'
import { dictionaryRepository } from '~/03.domain/dictionary/api'
import { highlightsRepository } from '~/03.domain/highlight/api'
import { createLearningRepository } from '~/03.domain/learning/api'
import { pushRepository } from '~/03.domain/notifications/api'
import { catalogPluginRepository, DefaultPluginRepository } from '~/03.domain/plugin/api'
import { quizRepository } from '~/03.domain/quiz/api'
import { authRepository } from '~/03.domain/session/api'
import { storageRepository } from '~/03.domain/storage/api'
import { subscriptionRepository } from '~/03.domain/subscription/api'

export function createRepositories(): Repositories {
  const bookRepository = createBookRepository()

  return {
    activity: activityRepository,
    analysis: analysisRepository,
    auth: authRepository,
    book: bookRepository,
    catalogPlugin: catalogPluginRepository,
    dictionary: dictionaryRepository,
    learning: createLearningRepository(bookRepository),
    highlights: highlightsRepository,
    plugin: new DefaultPluginRepository(),
    push: pushRepository,
    quiz: quizRepository,
    storage: storageRepository,
    subscription: subscriptionRepository,
  }
}
