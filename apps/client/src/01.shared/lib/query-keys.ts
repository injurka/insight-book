import type { EntryKey, UseQueryEntryFilter } from '@pinia/colada'
import type { DictionaryPageOptions } from '~/01.shared/types/schemas/dictionary.schema'
import { ref } from 'vue'

// Server-backed query data must not be shared between authenticated sessions.
// The scope is rotated by the auth store after restoring or changing identity;
// including it in the key also makes a logout/login cycle start with a fresh
// query entry instead of briefly rendering the previous user's data.
const authQueryScope = ref('anonymous:0')
let authQueryScopeRevision = 0
const authQueryIdentity = ref<string | null>(null)

export function currentQueryScope() {
  return authQueryScope.value
}

export function currentAccountId() {
  return authQueryIdentity.value
}

export function setAuthQueryScope(identity: string | null): void {
  if (authQueryIdentity.value === identity)
    return

  authQueryIdentity.value = identity
  authQueryScopeRevision++
  authQueryScope.value = `${identity || 'anonymous'}:${authQueryScopeRevision}`
}

export function scopedQueryKey(key: EntryKey): EntryKey {
  return [...key, authQueryScope.value]
}

/** A family may include a language, a page or filters before the account revision. */
export function scopedQueryFilter(key: EntryKey): UseQueryEntryFilter {
  const scope = authQueryScope.value

  return { key, predicate: entry => entry.key.at(-1) === scope }
}

export interface PublicBooksQueryParams {
  page?: number
  tag?: string
  search?: string
  lang?: string
}

export const queryKeys = {
  books: Object.assign((id?: number | null) => (id !== null && id !== undefined ? (['books', id] as const) : (['books'] as const)), {
    all: ['books'] as const,
    byId: (id: number | null) => ['books', id] as const,
    sentenceCoverage: (id: number | null) => ['books', id, 'sentence-coverage'] as const,
    public: (params?: PublicBooksQueryParams) => ['books', 'public', params ?? null] as const,
  }),
  decks: Object.assign(() => ['decks'] as const, {
    all: ['decks'] as const,
  }),
  dictionary: Object.assign(() => ['dictionary'] as const, {
    all: ['dictionary'] as const,
    page: (options: DictionaryPageOptions, targetLang: string) => ['dictionary', 'page', targetLang, options] as const,
  }),
  highlights: Object.assign((bookId?: number | null) => (bookId !== null && bookId !== undefined ? (['highlights', bookId] as const) : (['highlights'] as const)), {
    all: ['highlights'] as const,
    byBookId: (bookId: number | null) => ['highlights', bookId] as const,
  }),
  toc: Object.assign((bookId?: number | null) => (bookId !== null && bookId !== undefined ? (['toc', bookId] as const) : (['toc'] as const)), {
    all: ['toc'] as const,
    byBookId: (bookId: number | null) => ['toc', bookId] as const,
  }),
  plugins: {
    my: ['plugins', 'my'] as const,
    catalogApproved: ['plugins', 'catalog', 'approved'] as const,
    catalogMine: ['plugins', 'catalog', 'mine'] as const,
  },
}

export const QUERY_KEYS = queryKeys

/** Capture a revision, including sign-out and sign-in as the same user. */
export function captureQueryScope() {
  const scope = authQueryScope.value

  return () => scope === authQueryScope.value
}

/** Ignore stale notifications even if a transport cancelled before the query scope changed. */
export function shouldReportQueryError(error: unknown, isCurrent: () => boolean) {
  return isCurrent() && !(error instanceof DOMException && error.name === 'AbortError')
}
