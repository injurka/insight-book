import type { Router, RouterOptions } from 'vue-router'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { rememberLibraryPath } from '~/01.shared/lib/book-navigation'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'

const MAIN_SCROLLER_SELECTOR = '.main-scroll-viewport'

interface ScrollPosition {
  main: number
  grid: number
}

const topPosition: ScrollPosition = { main: 0, grid: 0 }
const mainScrollPositions = new Map<string, ScrollPosition>()
let scrollRestorationRevision = 0

let pendingMainScrollTop: ScrollPosition | null = null

/** Скролл-контейнер приложения (.main-scroll-viewport из DefaultLayout, общий для всех страниц) */
function findScroller(): HTMLElement | null {
  return document.querySelector<HTMLElement>(MAIN_SCROLLER_SELECTOR)
}

/**
 * Восстанавливает scrollTop контейнера. Контент страницы может дорисоваться
 * позже (асинхронные данные, обложки) — тогда scrollTop клампится высотой
 * неполного контента. Поэтому повторяем попытку несколько кадров, пока
 * позиция не «приклеится».
 */
function restoreScrollTop(position: ScrollPosition): void {
  const revision = ++scrollRestorationRevision
  let attempts = 0
  const tick = () => {
    if (revision !== scrollRestorationRevision || attempts >= 30)
      return

    const scroller = findScroller()
    attempts++

    if (!scroller) {
      requestAnimationFrame(tick)

      return
    }

    const grid = scroller.querySelector<HTMLElement>('.library-scroll-viewport')
    const gridTop = grid?.scrollTop ?? 0

    if (scroller.scrollTop !== position.main || gridTop !== position.grid) {
      scroller.scrollTop = position.main

      if (grid && gridTop !== position.grid)
        grid.scrollTop = position.grid

      requestAnimationFrame(tick)
    }
  }

  tick()
}

/** Применяет позицию только после исчезновения предыдущей страницы. */
export function applyPendingMainScroll(): void {
  if (pendingMainScrollTop == null)
    return

  const top = pendingMainScrollTop
  pendingMainScrollTop = null

  restoreScrollTop(top)
}

export const scrollBehavior: NonNullable<RouterOptions['scrollBehavior']> = (to, from, savedPosition) => {
  // Восстанавливаем сохраненную позицию при popstate («Назад»/«Вперед»)
  // либо при возврате с деталей книги на главную
  const isReturningToHomeFromBook = to.name === AppRouteNames.Home && from.name === AppRouteNames.BookInfo

  if (savedPosition || isReturningToHomeFromBook) {
    const top = mainScrollPositions.get(to.fullPath)

    if (top != null) {
      if (to.path === from.path)
        restoreScrollTop(top)
      else
        pendingMainScrollTop = top

      return
    }
  }

  if (to.path === from.path)
    restoreScrollTop(topPosition)
  else
    pendingMainScrollTop = topPosition
}

export function setupScrollHistory(router: Router) {
  registerSessionCleanup(() => {
    rememberLibraryPath('/')
    mainScrollPositions.clear()
    scrollRestorationRevision++
    pendingMainScrollTop = null
  })
  router.beforeEach((_to, from) => {
    scrollRestorationRevision++
    pendingMainScrollTop = null

    if (from.name === AppRouteNames.Home)
      rememberLibraryPath(from.fullPath)

    if (from.name) {
      const scroller = findScroller()

      if (scroller) {
        mainScrollPositions.set(from.fullPath, {
          main: scroller.scrollTop,
          grid: scroller.querySelector<HTMLElement>('.library-scroll-viewport')?.scrollTop ?? 0,
        })

        // Bound the history even when each search keystroke changes the query.
        if (mainScrollPositions.size > 100)
          mainScrollPositions.delete(mainScrollPositions.keys().next().value!)
      }
    }
  })
}
