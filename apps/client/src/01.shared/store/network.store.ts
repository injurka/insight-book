import { registerForcedOfflineReader } from '~/01.shared/lib/network-state'
import { conflictedChangesCount, failedByType, failedOutboxCount, isOutboxSyncing, legacyDictionaryCount, outboxService } from '~/01.shared/services/outbox.service'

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
      registerForcedOfflineReader(() => this.isForcedOffline)

      if (typeof window === 'undefined')
        return

      window.addEventListener('online', async () => {
        if (!this.isForcedOffline)
          await restoreSession?.().catch(error => console.warn('Session restore failed on reconnect', error))

        this.isOnline = navigator.onLine

        if (!this.effectiveOffline)
          void outboxService.flush().catch(() => {})
      })

      window.addEventListener('offline', () => {
        this.isOnline = false
      })

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && !this.effectiveOffline)
          void outboxService.flush().catch(() => {})
      })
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
      registerForcedOfflineReader(() => this.isForcedOffline)
      this.isForcedOffline = true
      this.isTimeoutModalOpen = false
      this.clearLoadingTimer()
      this.abortAllPendingRequests()
    },

    exitOfflineMode() {
      registerForcedOfflineReader(() => this.isForcedOffline)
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
