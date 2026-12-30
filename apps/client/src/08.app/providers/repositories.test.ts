import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { provideRepositories, useRepos } from '~/03.domain/repositories'
import { createLearningHub } from '../plugins/learning'
import { createApiFacade } from '../plugins/plugin-api'
import { createRepositories } from './repositories'

function client() {
  const app = createApp({ render: () => null })
  const pinia = createPinia()
  app.use(pinia)
  const repositories = createRepositories()
  provideRepositories(app, pinia, repositories)
  app.mount(document.createElement('div'))

  return { app, pinia, repositories }
}

it('isolates app injection and Pinia callbacks and releases their repositories on unmount', () => {
  const first = client()
  const second = client()
  expect(first.repositories.book).not.toBe(second.repositories.book)
  expect(first.repositories.learning).not.toBe(second.repositories.learning)
  expect(first.app.runWithContext(useRepos)).toBe(first.repositories)
  expect(second.app.runWithContext(useRepos)).toBe(second.repositories)
  setActivePinia(first.pinia)
  expect(useRepos()).toBe(first.repositories)
  first.app.unmount()
  expect(() => useRepos()).toThrow('Register repositories')
  setActivePinia(second.pinia)
  expect(useRepos()).toBe(second.repositories)
  second.app.unmount()
})

it('keeps delayed plugin calls bound to the application that activated them', async () => {
  const first = client()
  const submitReview = vi.fn()
  first.repositories.dictionary = { ...first.repositories.dictionary, submitReview }
  const getPage = vi.spyOn(first.repositories.book, 'getPage').mockResolvedValue(null)
  const router = createRouter({ history: createMemoryHistory(), routes: [] })
  const api = first.app.runWithContext(createApiFacade)
  const learning = first.app.runWithContext(() => createLearningHub().forPlugin('example', router))
  const second = client()
  const otherReview = vi.fn()
  second.repositories.dictionary = { ...second.repositories.dictionary, submitReview: otherReview }
  const otherPage = vi.spyOn(second.repositories.book, 'getPage').mockResolvedValue(null)

  try {
    setActivePinia(second.pinia)
    await api.dictionary.submitGrade(15, 2)
    await learning.wordContext(
      {
        id: 8,
        language: 'en',
        title: 'Book',
        totalPages: 4,
        currentPage: 1,
      },
      1,
      ['go'],
      new AbortController().signal,
    )
    expect(submitReview).toHaveBeenCalledWith(15, 2)
    expect(otherReview).not.toHaveBeenCalled()
    expect(getPage).toHaveBeenCalledOnce()
    expect(otherPage).not.toHaveBeenCalled()
  }
  finally {
    first.app.unmount()
    second.app.unmount()
  }
})
