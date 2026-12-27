import type { Pinia } from 'pinia'
import type { useGlobalSettingsStore } from '~/03.domain/settings'
import { watch } from 'vue'
import { isTauri } from '~/01.shared/lib/env'

/** Настройка Eruda (девтулы для мобильного приложения, PWA и веб-окружения) */
export function setupMobileDevtools(settingsStore: ReturnType<typeof useGlobalSettingsStore>, signal: AbortSignal) {
  void import('~/00.infrastructure/platform/eruda.service').then(({ setErudaEnabled }) => {
    if (signal.aborted)
      return

    const stop = watch(() => settingsStore.enableEruda, (enabled) => {
      void setErudaEnabled(enabled).catch((err: unknown) => {
        console.error('[Eruda] Failed to update developer console state:', err)
      })
    }, { immediate: true })
    signal.addEventListener('abort', () => stop(), { once: true })
  }).catch((err: unknown) => {
    console.error('[Eruda] Failed to load developer console:', err)
  })
}

/** Фоновые неблокирующие задачи после монтирования */
export function initDeferredTasks(pinia: Pinia, signal: AbortSignal) {
  // Обновления платформы (Tauri / PWA)
  setupPlatformUpdaters(pinia, signal).catch((err: unknown) => console.warn('[bootstrap] Platform updater setup failed:', err))

  // Слушатели событий
  Promise.all([
    import('~/08.app/events/dictionary-events'),
    import('~/08.app/events/reader-events'),
  ]).then(([
    { setupDictionaryEvents },
    { setupReaderEvents },
  ]) => {
    if (signal.aborted)
      return

    setupDictionaryEvents(signal)
    setupReaderEvents(signal)
  }).catch(err => console.error('[bootstrap] Failed to setup events:', err))
}

/** Инициализаторы обновлений в зависимости от окружения */
async function setupPlatformUpdaters(pinia: Pinia, signal: AbortSignal) {
  if (isTauri) {
    const { initializeTauriUpdater } = await import('~/03.domain/platform/updater')

    if (!signal.aborted)
      await initializeTauriUpdater(pinia)
  }
  else if ('serviceWorker' in navigator) {
    const { initializePwaUpdater } = await import('~/08.app/bootstrap/pwa.service')

    if (!signal.aborted)
      initializePwaUpdater(pinia, signal)
  }
}
