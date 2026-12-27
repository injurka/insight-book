import { createPinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { createApp } from 'vue'
import { provideRepositories, useRepos } from '~/03.domain/repositories'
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
