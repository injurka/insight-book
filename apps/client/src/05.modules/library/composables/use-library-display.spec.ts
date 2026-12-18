import { expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useLibraryDisplay } from './use-library-display'

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown> }))
vi.mock('vue-router', () => ({ useRoute: () => state, useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('~/00.plugins/i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))
vi.mock('../store/library.store', () => ({
  useLibraryStore: () => ({
    books: [
      { id: 1, title: 'Преступление', author: 'Достоевский' },
      { id: 2, title: 'Доход 10% за год' },
    ],
  }),
}))

it.each([
  [{ q: 'ДОСТОЕВСКИИ\u0306' }, [1]],
  [{ q: '%' }, [2]],
  [{ q: ['one', 'two'], view: 'missing', lang: ['ru'] }, [1, 2]],
] as const)('handles library filters from %j', (query, expected) => {
  state.query = query
  const scope = effectScope()

  try {
    const display = scope.run(() => useLibraryDisplay())!
    expect(display.displayGroups.value[0]?.books?.map(book => book.id)).toEqual(expected)
  }
  finally {
    scope.stop()
  }
})
