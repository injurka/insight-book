import type { SyncNotificationPhase, SyncProgressNotificationOptions } from '../model/sync-notifications'
import type { AnalysisContext, BookSyncOptions, CoverHandler, SyncBook } from './book-sync-model'
import { ref, watch } from 'vue'
import { useTracking } from '~/00.infrastructure/telemetry/use-tracking'
import { DEFAULT_TTS_VOICE } from '~/01.shared/constants/tts'
import { i18n } from '~/01.shared/locales/i18n'
import { useRepos } from '~/03.domain/repositories'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { createSyncProgress, defaultSyncOptions, isTokenLimitError, resolveSyncOptions, resolveSyncPages } from './book-sync-model'
import { startBookSyncNotification } from './book-sync-notification.service'
import { executeBookSync } from './book-sync-pages'

export function useBookSync(onCover?: CoverHandler) {
  const syncState = ref<'idle' | 'running' | 'finished' | 'error'>('idle')
  const syncErrorCode = ref<string | null>(null)

  const syncProgress = ref(createSyncProgress())
  const syncOptions = ref(defaultSyncOptions())
  const repos = useRepos()
  const { trackEvent } = useTracking()
  const settingsStore = useGlobalSettingsStore()
  let syncAbortController: AbortController | null = null
  const syncActivity = ref<{ phase: SyncNotificationPhase, currentPage: number }>({ phase: 'preparing', currentPage: 0 })
  let stopNotification: (() => Promise<void>) | undefined

  function startSyncProgressNotification(notificationOptions: SyncProgressNotificationOptions | undefined): void {
    if (!notificationOptions)
      return

    stopNotification = startBookSyncNotification(notificationOptions, () => ({
      ...syncProgress.value,
      ...syncActivity.value,
    }))
  }

  async function stopSyncProgressNotification(): Promise<void> {
    const stop = stopNotification
    stopNotification = undefined
    await stop?.()
  }

  function cancelSync(): void {
    if (syncAbortController) {
      syncAbortController.abort()
      syncAbortController = null
    }

    void stopSyncProgressNotification()

    syncState.value = 'idle'
    syncErrorCode.value = null
  }

  function clearSync() {
    cancelSync()
    syncProgress.value = createSyncProgress()
    syncOptions.value = defaultSyncOptions()
  }

  function finishBookSync(ctx: AnalysisContext) {
    const progress = ctx.progress
    const failed = new Set([...progress.missing, ...progress.unrecognized, ...progress.analysisFailed, ...progress.audioFailed])
    progress.pagesTotal = progress.selectedPages?.length ?? ctx.totalPages
    progress.pagesDone = Math.max(0, progress.pagesTotal - failed.size)

    if (failed.size) {
      syncState.value = 'error'
      syncErrorCode.value = 'PARTIAL_SYNC'
      progress.currentTask = [
        progress.missing.length ? i18n.global.t('manga.partial', { pages: progress.missing.join(', ') }) : '',
        progress.unrecognized.length ? i18n.global.t('manga.ocrMissing', { pages: progress.unrecognized.join(', ') }) : '',
        progress.analysisFailed.length ? i18n.global.t('bookInfo.analysisFailed', { pages: progress.analysisFailed.join(', ') }) : '',
        progress.audioFailed.length ? i18n.global.t('bookInfo.audioFailed', { pages: progress.audioFailed.join(', ') }) : '',
      ].filter(Boolean).join(' · ')
    }
    else {
      syncState.value = 'finished'
      ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.completed')
    }
  }

  function handleSyncFailure(e: unknown) {
    const err = e as Error

    if (err.message === 'Aborted' || err.name === 'AbortError') {
      syncState.value = 'idle'
      syncErrorCode.value = null
    }
    else {
      syncState.value = 'error'

      if (isTokenLimitError(err)) {
        syncErrorCode.value = 'TOKEN_LIMIT_EXCEEDED'
        syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.tokenLimitExceeded')
      }
      else {
        syncErrorCode.value = (err as Error & { code?: string }).code || 'UNKNOWN_ERROR'
        syncProgress.value.currentTask = i18n.global.t('bookInfo.syncTask.error', {
          message: err.message,
        })
      }
    }
  }

  async function startWholeBookSync(book: SyncBook | null | undefined, options: BookSyncOptions, notificationOptions?: SyncProgressNotificationOptions): Promise<void> {
    if (!book || syncState.value === 'running')
      return

    const selection = resolveSyncPages(book, options)

    if (!selection)
      return

    const { selectedPages, retryPages, pagesTotal } = selection
    const bookId = book.id
    syncOptions.value = resolveSyncOptions(book, options)

    trackEvent('book_sync_started', { ...syncOptions.value })

    syncState.value = 'running'
    const controller = new AbortController()
    syncAbortController = controller
    const { signal } = controller
    const stopLanguageWatch = watch(() => settingsStore.appLanguage, () => controller.abort(), { flush: 'sync' })
    const batchSize = settingsStore.useCustomLlm ? 1 : 5
    const concurrencyLimit = batchSize

    syncProgress.value = {
      ...createSyncProgress(),
      bookId,
      selectedPages,
      pagesTotal,
      currentTask: i18n.global.t('bookInfo.syncTask.preparing'),
    }

    syncActivity.value = { phase: 'preparing', currentPage: 0 }

    const ctx: AnalysisContext = {
      repos,
      voice: settingsStore.ttsVoice || DEFAULT_TTS_VOICE,
      onCover,
      progress: syncProgress.value,
      activity: syncActivity.value,
      retryPages,
      bookId,
      language: book.language,
      targetLanguage: settingsStore.appLanguage,
      totalPages: book.totalPages,
      signal,
      batchSize,
      concurrencyLimit,
    }

    try {
      syncErrorCode.value = null
      startSyncProgressNotification(notificationOptions)
      await executeBookSync(book, syncOptions.value, ctx)
      signal.throwIfAborted()
      finishBookSync(ctx)
    }
    catch (e) {
      if (syncAbortController === controller)
        handleSyncFailure(e)
    }
    finally {
      stopLanguageWatch()

      if (syncAbortController === controller) {
        syncAbortController = null
        await stopSyncProgressNotification()
      }
    }
  }

  return {
    syncState,
    syncErrorCode,
    syncProgress,
    syncOptions,
    startWholeBookSync,
    cancelSync,
    clearSync,
  }
}
