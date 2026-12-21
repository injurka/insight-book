import type { RouteLocationNormalized } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { learningScope } from '~/01.shared/repositories/learning.repository'

function startPath(path: string | null) {
  return path && /^\/(?:dictionary|notebook|plugin\/today|plugin\/reading-insights|book\/\d+|reader\?bookId=\d+(?:&page=\d+)?)$/.test(path)
    ? path
    : null
}

export function startDestination() {
  const scope = learningScope()

  if (!scope)
    return null

  switch (localStorage.getItem(`today-start:${scope}`)) {
    case 'today': return '/plugin/today'
    case 'last': return startPath(localStorage.getItem(`today-last:${scope}`))
    case 'latest': return startPath(localStorage.getItem(`today-reader:${scope}`))
    default: return null
  }
}

export function rememberDestination(to: RouteLocationNormalized) {
  const scope = learningScope()

  if (!scope)
    return

  const path = to.name === AppRouteNames.Reader ? `/reader?bookId=${to.query.bookId}` : to.path

  if (to.name === AppRouteNames.Reader && startPath(path))
    localStorage.setItem(`today-reader:${scope}`, path)

  if (startPath(path))
    localStorage.setItem(`today-last:${scope}`, path)
  else if (to.name === AppRouteNames.Home)
    localStorage.removeItem(`today-last:${scope}`)
}
