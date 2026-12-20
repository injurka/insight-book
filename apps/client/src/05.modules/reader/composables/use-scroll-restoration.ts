import type { Ref } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { onUnmounted, ref } from 'vue'

const SCROLL_KEY_PREFIX = 'insight_scroll_'
const MAX_STORED_SCROLL_KEYS = 50

function getScrollScope(): string {
  try {
    const uid = localStorage.getItem('insight_uid')

    return uid ? `u${uid}` : 'local'
  }
  catch {
    return 'local'
  }
}

function buildScrollKey(bookId: number, pageNum: number): string {
  return `${SCROLL_KEY_PREFIX}${getScrollScope()}_${bookId}_${pageNum}`
}

function pruneExcessScrollKeys(activeBookKeyPrefix: string, keepKey: string): void {
  try {
    const scopePrefix = `${SCROLL_KEY_PREFIX}${getScrollScope()}_`
    const keys: string[] = []

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)

      if (!key)
        continue

      // Remove older page positions for the same book so each book keeps only its latest page
      if (key.startsWith(activeBookKeyPrefix) && key !== keepKey) {
        localStorage.removeItem(key)
        continue
      }

      if (key.startsWith(scopePrefix))
        keys.push(key)
    }

    if (keys.length > MAX_STORED_SCROLL_KEYS) {
      const toEvict = keys.filter(k => k !== keepKey).slice(0, keys.length - MAX_STORED_SCROLL_KEYS)

      for (const key of toEvict)
        localStorage.removeItem(key)
    }
  }
  catch { }
}

function writeScrollPercent(bookId: number, pageNum: number, percent: string): void {
  const key = buildScrollKey(bookId, pageNum)
  const bookPrefix = `${SCROLL_KEY_PREFIX}${getScrollScope()}_${bookId}_`

  try {
    localStorage.setItem(key, percent)
    pruneExcessScrollKeys(bookPrefix, key)
  }
  catch { }
}

function readScrollPercent(bookId: number, pageNum: number): number {
  try {
    const saved = localStorage.getItem(buildScrollKey(bookId, pageNum))

    if (saved === null)
      return 0

    const parsed = Number.parseFloat(saved)

    return Number.isNaN(parsed) ? 0 : parsed
  }
  catch {
    return 0
  }
}

export function useScrollRestoration(
  scrollContainerRef: Ref<HTMLElement | null> | Readonly<Ref<HTMLElement | null>>,
  getBookId: () => number | undefined,
  getPageNum: () => number | undefined,
  getIsLoading: () => boolean,
) {
  const isRestoringScroll = ref(false)
  let restoreInterval: ReturnType<typeof setInterval> | null = null
  let listenerAttachTimer: ReturnType<typeof setTimeout> | null = null
  let activeCleanup: (() => void) | null = null
  let pending: { bookId: number, pageNum: number, percent: number } | null = null

  function stopActiveRestoration() {
    activeCleanup?.()
    activeCleanup = null
  }

  function persistScrollPosition() {
    if (isRestoringScroll.value || !scrollContainerRef.value || getIsLoading())
      return

    const bookId = getBookId()
    const pageNum = getPageNum()

    if (!bookId || !pageNum)
      return

    const el = scrollContainerRef.value
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)

    if (maxScroll <= 1)
      return

    const scrollPercent = Math.max(0, Math.min(1, el.scrollTop / maxScroll))
    writeScrollPercent(bookId, pageNum, scrollPercent.toString())
  }

  const saveScrollPosition = useDebounceFn(persistScrollPosition, 300)

  function restoreScrollPosition() {
    stopActiveRestoration()

    const bookId = getBookId()
    const pageNum = getPageNum()

    if (!scrollContainerRef.value || !bookId || !pageNum)
      return

    // Commit the new position only when its content has actually mounted.
    if (pending?.bookId === bookId && pending.pageNum === pageNum) {
      writeScrollPercent(bookId, pageNum, String(pending.percent))
      pending = null
    }

    const percent = readScrollPercent(bookId, pageNum)
    isRestoringScroll.value = true

    const el = scrollContainerRef.value
    let attempts = 0
    let stableCount = 0
    let lastHeight = 0

    const stopRestoration = () => {
      if (restoreInterval) {
        clearInterval(restoreInterval)
        restoreInterval = null
      }

      if (listenerAttachTimer) {
        clearTimeout(listenerAttachTimer)
        listenerAttachTimer = null
      }

      isRestoringScroll.value = false
      el.removeEventListener('wheel', stopRestoration)
      el.removeEventListener('touchstart', stopRestoration)
      el.removeEventListener('mousedown', stopRestoration)
      activeCleanup = null
    }

    activeCleanup = stopRestoration

    listenerAttachTimer = setTimeout(() => {
      listenerAttachTimer = null

      if (isRestoringScroll.value) {
        el.addEventListener('wheel', stopRestoration, { passive: true, once: true })
        el.addEventListener('touchstart', stopRestoration, { passive: true, once: true })
        el.addEventListener('mousedown', stopRestoration, { passive: true, once: true })
      }
    }, 200)

    const apply = () => {
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
      el.scrollTop = percent * maxScroll

      const mainContent = document.querySelector('.main-content')

      if (mainContent)
        mainContent.scrollTop = 0

      if (el.scrollHeight === lastHeight && el.scrollHeight > el.clientHeight) {
        stableCount++
      }
      else {
        stableCount = 0
        lastHeight = el.scrollHeight
      }

      if (stableCount >= 3 || attempts >= 25)
        stopRestoration()
    }

    apply()

    // The top does not move while content loads. A later write would undo a fast scroll.
    if (percent === 0) {
      stopRestoration()

      return
    }

    restoreInterval = setInterval(() => {
      attempts++
      apply()
    }, 50)
  }

  function setScrollIntent(bookId: number, pageNum: number, position: 'top' | 'bottom') {
    stopActiveRestoration()
    persistScrollPosition()
    pending = { bookId, pageNum, percent: position === 'top' ? 0 : 1 }
  }

  onUnmounted(stopActiveRestoration)

  return {
    isRestoringScroll,
    saveScrollPosition,
    restoreScrollPosition,
    setScrollIntent,
  }
}
