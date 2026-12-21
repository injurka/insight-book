import { AppRouteNames } from '~/01.shared/constants/routes'

const protectedRouteNames = new Set<AppRouteNames>([
  AppRouteNames.Dictionary,
  AppRouteNames.BookDeck,
  AppRouteNames.Reader,
  AppRouteNames.Settings,
  AppRouteNames.Limits,
  AppRouteNames.Notebook,
])

export function isProtectedRoute(name: string | symbol | null | undefined): boolean {
  return name === 'plugin-today-index' || name === 'plugin-reading-insights-index' || protectedRouteNames.has(name as AppRouteNames)
}

export function shouldWaitForAuth(toName: string | symbol | null | undefined, isAuthReady: boolean, isAuthRefreshing: boolean): boolean {
  return !isAuthReady || (isAuthRefreshing && isProtectedRoute(toName))
}
