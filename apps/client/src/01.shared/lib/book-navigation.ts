import type { LocationQuery, RouteLocationNormalized } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'

const OAUTH_BOOK_KEY = 'oauth_book_destination'

function positiveId(value: unknown): string | undefined {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : undefined
}

/** Carry only validated book coordinates through authentication, never an arbitrary URL. */
export function bookQuery(to: Pick<RouteLocationNormalized, 'name' | 'query' | 'params'>) {
  if (to.name === AppRouteNames.BookInfo) {
    const id = positiveId(to.params.id)

    return id ? { info: id } : undefined
  }

  if (to.name !== AppRouteNames.Reader)
    return

  const bookId = positiveId(to.query.bookId)
  const page = positiveId(to.query.page)

  return bookId ? { bookId, ...(page && { page }) } : undefined
}

export function resumeBook(query: LocationQuery = {}) {
  const bookId = positiveId(query.bookId)
  const page = positiveId(query.page)
  const info = positiveId(query.info)

  if (bookId)
    return { name: AppRouteNames.Reader, query: { bookId, ...(page && { page }) } }

  if (info)
    return { name: AppRouteNames.BookInfo, params: { id: info } }

  return { name: AppRouteNames.Home }
}

export function saveOAuthBook(query: LocationQuery) {
  const target = resumeBook(query)

  try {
    sessionStorage.setItem(OAUTH_BOOK_KEY, JSON.stringify(target.query ?? {}))
  }
  catch { /* Login can proceed even without session storage. */ }
}

export function resumeOAuthBook() {
  try {
    const raw = sessionStorage.getItem(OAUTH_BOOK_KEY)
    sessionStorage.removeItem(OAUTH_BOOK_KEY)

    return resumeBook(raw ? JSON.parse(raw) ?? {} : {})
  }
  catch {
    return resumeBook()
  }
}

let lastLibraryPath = '/'

export function rememberLibraryPath(path: string) {
  lastLibraryPath = path
}

export function libraryReturnPath() {
  return lastLibraryPath
}
