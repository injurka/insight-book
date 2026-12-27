/* eslint-disable no-console */
import type { Pinia } from 'pinia'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import { watch } from 'vue'
import { usePwaStore } from '~/03.domain/notifications'
import router from '~/08.app/router/router'

/**
 * Инициализирует PWA и периодическую проверку обновлений.
 */
function initializePwaUpdater(pinia: Pinia, signal?: AbortSignal): void {
  if (import.meta.env.DEV || signal?.aborted)
    return

  const pwaStore = usePwaStore(pinia)
  const intervalMS = 10 * 60 * 1000
  let timer: ReturnType<typeof setInterval> | undefined

  const {
    offlineReady,
    needRefresh,
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(registration) {
      if (registration && !signal?.aborted) {
        clearInterval(timer)
        timer = setInterval(async () => {
          try {
            if (registration.installing || !navigator.onLine)
              return

            await registration.update()
          }
          catch (error) {
            console.warn('SW update check failed:', error)
          }
        }, intervalMS)
      }
    },
    onRegisterError(error) {
      console.error('Error during Service Worker registration:', error)
    },
  })

  const stopReady = watch(() => offlineReady.value, (value) => {
    console.log(`App ready to work offline: ${value}`)
    pwaStore.setOfflineReady(value)
  }, { immediate: true })

  const stopRefresh = watch(() => needRefresh.value, (value) => {
    console.log(`New content available, show refresh prompt: ${value}`)
    pwaStore.setNeedRefresh(value)
  }, { immediate: true })

  pwaStore.setUpdateFunction(updateServiceWorker)
  signal?.addEventListener('abort', () => {
    clearInterval(timer)
    stopReady()
    stopRefresh()
    pwaStore.setUpdateFunction(null)
  }, { once: true })

  // Перехватываем сообщение от ServiceWorker при клике на Push
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', async (event) => {
      if (event.data && event.data.type === 'NAVIGATE' && event.data.url) {
        try {
          const { useAnalysisStore } = await import('~/03.domain/analysis')

          if (signal?.aborted)
            return

          const analysisStore = useAnalysisStore(pinia)
          analysisStore.isPageAnalysisModalOpen = false
          analysisStore.closeDictionaryEditor()
        }
        catch (e) {
          console.warn('Failed to close global modals before navigation:', e)
        }

        if (!signal?.aborted)
          await router.push(event.data.url)
      }
    }, { signal })
  }
}

export { initializePwaUpdater }
