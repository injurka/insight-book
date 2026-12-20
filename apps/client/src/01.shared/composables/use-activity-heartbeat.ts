import type { ActivitySection } from '~/01.shared/types/schemas/activity.schema'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useRepos } from '~/00.plugins/di'
import { AppRouteNames } from '~/01.shared/constants/routes'
import { useAuthStore } from '~/01.shared/store/auth.store'

const TICK_INTERVAL_MS = 5_000
const FLUSH_THRESHOLD_SECONDS = 30
const MIN_FLUSH_SECONDS = 5
const DEFAULT_IDLE_TIMEOUT_MS = 60_000
const READER_IDLE_TIMEOUT_MS = 90_000
const MAX_SINGLE_TICK_MS = 10_000

const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart', 'wheel'] as const

const trainingActive = ref(false)

export function setTrainingActive(active: boolean) {
  trainingActive.value = active
}

export function resolveActivitySection(routeName: unknown): ActivitySection {
  if (trainingActive.value)
    return 'srs'

  if (routeName === AppRouteNames.Reader)
    return 'reader'

  if (routeName === AppRouteNames.Home || routeName === AppRouteNames.BookInfo)
    return 'library'

  return 'other'
}

export function useActivityHeartbeat() {
  const { activity } = useRepos()
  const authStore = useAuthStore()
  const route = useRoute()

  let currentSection: ActivitySection = resolveActivitySection(route.name)
  const pending = new Map<ActivitySection, number>()
  let lastTickAt = Date.now()
  let lastInteractionAt = Date.now()
  let timerId: ReturnType<typeof setInterval> | null = null

  function isVisible(): boolean {
    return typeof document === 'undefined' || document.visibilityState === 'visible'
  }

  function isTrackingAllowed(): boolean {
    return Boolean(authStore.user) && isVisible()
  }

  function getIdleTimeoutMs(): number {
    return currentSection === 'reader' ? READER_IDLE_TIMEOUT_MS : DEFAULT_IDLE_TIMEOUT_MS
  }

  function accumulateElapsed(now: number = Date.now()): void {
    const delta = now - lastTickAt
    lastTickAt = now

    if (!isTrackingAllowed() || delta <= 0)
      return

    if (now - lastInteractionAt > getIdleTimeoutMs())
      return

    pending.set(currentSection, (pending.get(currentSection) ?? 0) + Math.min(delta, MAX_SINGLE_TICK_MS))
  }

  function flush(options?: { force?: boolean, keepalive?: boolean, sectionOverride?: ActivitySection }): void {
    accumulateElapsed()

    const account = authStore.user?.id
    const section = options?.sectionOverride ?? currentSection
    const pendingMs = pending.get(section) ?? 0
    const seconds = Math.min(300, Math.floor(pendingMs / 1000))
    const minRequired = options?.force ? MIN_FLUSH_SECONDS : FLUSH_THRESHOLD_SECONDS

    if (seconds < minRequired || !account)
      return

    pending.set(section, pendingMs - seconds * 1000)
    void activity.sendHeartbeat(seconds, section, { keepalive: options?.keepalive }).catch(() => {
      if (account === authStore.user?.id)
        pending.set(section, (pending.get(section) ?? 0) + seconds * 1000)
    })
  }

  function onInteraction(): void {
    const now = Date.now()
    lastInteractionAt = now
  }

  function onVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      flush({ force: true, keepalive: true })
    }
    else {
      const now = Date.now()
      lastTickAt = now
      lastInteractionAt = now
    }
  }

  function onPageHide(): void {
    flush({ force: true, keepalive: true })
  }

  watch(() => resolveActivitySection(route.name), (nextSection) => {
    if (nextSection !== currentSection) {
      const previousSection = currentSection
      flush({ force: true, sectionOverride: previousSection })
      currentSection = nextSection
      lastTickAt = Date.now()
      lastInteractionAt = Date.now()
    }
  })

  watch(() => authStore.user?.id, () => {
    pending.clear()
    const now = Date.now()
    lastTickAt = now
    lastInteractionAt = now
  }, { flush: 'sync' })

  onMounted(() => {
    const now = Date.now()
    lastTickAt = now
    lastInteractionAt = now

    for (const evt of INTERACTION_EVENTS)
      window.addEventListener(evt, onInteraction, { passive: true })

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)

    timerId = setInterval(() => {
      flush()
    }, TICK_INTERVAL_MS)
  })

  onUnmounted(() => {
    flush({ force: true, keepalive: true })

    if (timerId !== null) {
      clearInterval(timerId)
      timerId = null
    }

    for (const evt of INTERACTION_EVENTS)
      window.removeEventListener(evt, onInteraction)

    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', onPageHide)
  })
}
