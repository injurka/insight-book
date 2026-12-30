import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { isTauri } from '~/01.shared/lib/env'
import { oauthErrorKey } from '~/01.shared/lib/oauth-flow'
import { isOAuthAborted, isOAuthLinkSuccess, OAuthTimeoutError, pollOAuthStatus } from '~/01.shared/lib/poll-oauth-status'
import { captureQueryScope, currentQueryScope, shouldReportQueryError } from '~/01.shared/lib/query-keys'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'

export function useAccountSettings() {
  const authStore = useAuthStore()
  const repos = useRepos()
  const toast = useToast()
  const { locale, t } = useI18n()

  const user = computed(() => authStore.user)
  const isYandexLinked = computed(() => Boolean(authStore.user?.yandexId || authStore.user?.isYandexLinked))

  const isLinking = ref(false)
  const isUnlinking = ref(false)
  const isUnlinkModalVisible = ref(false)
  const providerToUnlink = ref<string | null>(null)
  const isUsernamePromptOpen = ref(false)

  let oauthAbortController: AbortController | null = null

  watch(currentQueryScope, () => {
    clearPolling()
    isLinking.value = false
    isUnlinking.value = false
    isUnlinkModalVisible.value = false
    providerToUnlink.value = null
    isUsernamePromptOpen.value = false
  }, { flush: 'sync' })

  function clearPolling() {
    oauthAbortController?.abort()
    oauthAbortController = null
  }

  async function completeNativeYandexLink(
    redirectUrl: string,
    sessionId: string,
    pollSecret: string | undefined,
    signal: AbortSignal,
  ) {
    await openUrl(redirectUrl)
    const data = await pollOAuthStatus(pollSignal => repos.auth.oauthStatus(sessionId, { signal: pollSignal, pollSecret }), { signal })

    if (!isOAuthLinkSuccess(data)) {
      toast.error(t(data.error ? oauthErrorKey(data.error) : 'settings.linkFailed'))

      return
    }

    await authStore.checkAuth()

    if (!signal.aborted)
      toast.success(t('settings.yandexLinkedSuccess'))
  }

  async function linkYandex() {
    if (isLinking.value)
      return

    const controller = new AbortController()
    oauthAbortController = controller
    isLinking.value = true

    try {
      const { redirectUrl, sessionId, pollSecret } = await repos.auth.startYandexLink({ mode: isTauri ? 'desktop' : 'web', locale: locale.value }, { signal: controller.signal })
      controller.signal.throwIfAborted()

      if (!isTauri || !sessionId) {
        window.location.assign(redirectUrl)

        return
      }

      await completeNativeYandexLink(
        redirectUrl,
        sessionId,
        pollSecret,
        controller.signal,
      )
    }
    catch (error) {
      if (!isOAuthAborted(controller.signal, error)) {
        toast.error(t(error instanceof OAuthTimeoutError ? 'signIn.oauthTimeout' : 'settings.linkFailed'))
      }
    }
    finally {
      if (oauthAbortController === controller) {
        clearPolling()
        isLinking.value = false
      }
    }
  }

  function openUnlinkModal(provider: string) {
    providerToUnlink.value = provider
    isUnlinkModalVisible.value = true
  }

  async function confirmUnlink(password: string) {
    if (isUnlinking.value || !providerToUnlink.value || !password)
      return

    const isCurrent = captureQueryScope()
    isUnlinking.value = true

    try {
      await authStore.unlinkProvider(providerToUnlink.value, password)

      if (!isCurrent())
        return

      toast.success(t('settings.yandexUnlinkedSuccess', 'Аккаунт Яндекс успешно отвязан'))
      isUnlinkModalVisible.value = false
    }
    catch (e: unknown) {
      if (shouldReportQueryError(e, isCurrent))
        toast.error(e instanceof Error ? e.message : t('common.error', 'Ошибка'))
    }
    finally {
      if (isCurrent())
        isUnlinking.value = false
    }
  }

  async function updateAvatar(file: File) {
    const isCurrent = captureQueryScope()

    try {
      await authStore.updateAvatar(file)

      if (isCurrent())
        toast.success(t('globalActions.avatarUpdated', 'Аватар успешно обновлен'))
    }
    catch (err: unknown) {
      if (shouldReportQueryError(err, isCurrent))
        toast.error(err instanceof Error ? err.message : t('common.avatarLoadError', 'Ошибка загрузки аватара'))
    }
  }

  async function updateUsername(newUsername: string) {
    const isCurrent = captureQueryScope()

    try {
      await authStore.updateUsername(newUsername)

      if (isCurrent())
        toast.success(t('globalActions.usernameUpdated', 'Имя пользователя обновлено'))
    }
    catch (err: unknown) {
      if (shouldReportQueryError(err, isCurrent))
        toast.error(err instanceof Error ? err.message : t('common.error', 'Ошибка'))
    }
  }

  onBeforeUnmount(() => {
    clearPolling()
  })

  return {
    user,
    isYandexLinked,
    isLinking,
    isUnlinking,
    isUnlinkModalVisible,
    providerToUnlink,
    isUsernamePromptOpen,
    linkYandex,
    openUnlinkModal,
    confirmUnlink,
    updateAvatar,
    updateUsername,
  }
}
