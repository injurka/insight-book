import { expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useLibraryDisplay } from './use-library-display'

const state = vi.hoisted(() => ({ extra: [] as object[], query: {} as Record<string, unknown> }))
vi.mock('vue-router', () => ({ useRoute: () => state, useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('~/01.shared/locales/i18n', () => ({ i18n: { global: { t: (key: string) => key } } }))
vi.mock('../store/library.store', () => ({
  useLibraryStore: () => ({
    books: [
      ...state.extra,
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

it('groups reading activity by age and prefers progress over book edits', () => {
  const now = Date.UTC(2026, 11, 21)
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  state.query = {}
  state.extra = [181, 31, 7, 180, 30, 8, 3].map(id => ({
    id,
    title: String(id),
    updatedAt: ago(0),
    progressUpdatedAt: ago(id),
  }))
  state.extra.push({ id: 42, title: 'Fallback', updatedAt: ago(4) })
  const scope = effectScope()

  try {
    const display = scope.run(() => useLibraryDisplay())!
    expect(display.displayGroups.value.map(group => [group.period, group.books?.map(book => book.id)])).toEqual([
      ['library.readingWeek', [3, 42, 7]],
      ['library.readingMonth', [8, 30]],
      ['library.readingHalfYear', [31, 180]],
      ['library.readingOlder', [181]],
      ['library.readingUndated', [1, 2]],
    ])
  }
  finally {
    scope.stop()
    clock.mockRestore()
    state.extra = []
  }
})
