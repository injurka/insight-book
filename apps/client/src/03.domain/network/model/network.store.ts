import { conflictedChangesCount, conflictedHighlightDrafts, failedByType, failedOutboxCount, isOutboxSyncing, legacyDictionaryCount, outboxService } from '~/00.infrastructure/outbox/outbox.service'
import { registerForcedOfflineReader } from '~/01.shared/lib/network-state'

const subscriptions = new WeakMap<object, AbortController>()

export interface NetworkState {
  isOnline: boolean
  isForcedOffline: boolean
  isTimeoutModalOpen: boolean
  isRequestPending: boolean
  pendingControllers: Set<AbortController>
  timeoutId: ReturnType<typeof setTimeout> | null
  retryHandler: (() => void) | null
}

export const useNetworkStore = defineStore('network', {
  state: (): NetworkState => ({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    isForcedOffline: false,
    isTimeoutModalOpen: false,
    isRequestPending: false,
    pendingControllers: new Set<AbortController>(),
    timeoutId: null,
    retryHandler: null,
  }),

  getters: {
    failedChangeCounts: () => Array.from(failedByType.value, ([type, count]) => ({ type, count })),
    failedChanges: () => failedOutboxCount.value,
    unassignedChanges: () => legacyDictionaryCount.value,
    quoteDrafts: () => conflictedHighlightDrafts.value,
    conflictedChanges: () => conflictedChangesCount.value,
    isSyncing: () => isOutboxSyncing.value,
    effectiveOffline(state): boolean {
      return !state.isOnline || state.isForcedOffline
    },
  },

  actions: {
    retryChanges(legacyTarget?: string, dismissConflicts = false) {
      return outboxService.retryFailed(legacyTarget, dismissConflicts)
    },

    initListeners(restoreSession?: () => Promise<void>) {
      const unregister = registerForcedOfflineReader(() => this.isForcedOffline)

      if (typeof window === 'undefined')
        return unregister

      subscriptions.get(this)?.abort()
      const controller = new AbortController()
      subscriptions.set(this, controller)
      const { signal } = controller

      window.addEventListener('online', async () => {
        if (!this.isForcedOffline)
          await restoreSession?.().catch(error => console.warn('Session restore failed on reconnect', error))

        if (signal.aborted)
          return

        this.isOnline = navigator.onLine

        if (!this.effectiveOffline)
          void outboxService.flush().catch(() => {})
      }, { signal })

      window.addEventListener('offline', () => {
        this.isOnline = false
      }, { signal })

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !this.effectiveOffline)
          void outboxService.flush().catch(() => {})
      }, { signal })

      return () => {
        unregister()
        controller.abort()

        if (subscriptions.get(this) === controller)
          subscriptions.delete(this)
      }
    },

    registerController(controller: AbortController) {
      this.pendingControllers.add(controller)
    },

    unregisterController(controller: AbortController) {
      this.pendingControllers.delete(controller)
    },

    startLoadingTimer(durationMs = 5000) {
      this.clearLoadingTimer()
      this.isRequestPending = true

      this.timeoutId = setTimeout(() => {
        if (this.isRequestPending && !this.isForcedOffline) {
          this.isTimeoutModalOpen = true
        }
      }, durationMs)
    },

    stopLoadingTimer() {
      this.isRequestPending = false
      this.clearLoadingTimer()
      this.isTimeoutModalOpen = false
    },

    clearLoadingTimer() {
      if (this.timeoutId) {
        clearTimeout(this.timeoutId)
        this.timeoutId = null
      }
    },

    retryRequest(durationMs = 5000) {
      this.isTimeoutModalOpen = false
      this.retryHandler?.()

      if (!this.retryHandler)
        this.startLoadingTimer(durationMs)
    },

    setRetryHandler(handler: (() => void) | null) {
      this.retryHandler = handler
    },

    enterOfflineMode() {
      this.isForcedOffline = true
      this.isTimeoutModalOpen = false
      this.clearLoadingTimer()
      this.abortAllPendingRequests()
    },

    exitOfflineMode() {
      this.isForcedOffline = false
      void outboxService.flush().catch(() => {})
    },

    abortAllPendingRequests() {
      this.pendingControllers.forEach((controller) => {
        try {
          controller.abort('Switching to offline mode due to timeout')
        }
        catch { }
      })
      this.pendingControllers.clear()
      this.isRequestPending = false
    },
  },
})
