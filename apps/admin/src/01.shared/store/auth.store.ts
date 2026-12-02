import type { AdminUser } from '~/01.shared/types/models'
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRepos } from '~/00.plugins/di'
import {
  clearAdminSession,
  getAdminAccessToken,
  purgeLegacyAdminStorage,
  setAdminSession,
} from '~/01.shared/lib/auth-session'

export const useAuthStore = defineStore('auth', () => {
  const repos = useRepos()

  const user = ref<AdminUser | null>(null)
  const isReady = ref(false)
  let pendingCheck: Promise<void> | null = null

  // Purge any legacy localStorage tokens left from older builds
  purgeLegacyAdminStorage()

  function expireSession() {
    clearAdminSession()
    user.value = null
    isReady.value = true
  }

  async function checkAuth(force = false) {
    if (pendingCheck)
      return pendingCheck

    if (isReady.value && !force)
      return

    pendingCheck = (async () => {
      try {
        purgeLegacyAdminStorage()

        if (!getAdminAccessToken()) {
          const restored = await repos.auth.refresh()

          if (!restored) {
            user.value = null

            return
          }
        }

        const res = await repos.auth.me()

        if (res.user && res.user.role === 'admin') {
          user.value = res.user
        }
        else {
          user.value = null
          await repos.auth.logout().catch(() => {})
        }
      }
      catch {
        clearAdminSession()
        user.value = null
      }
      finally {
        isReady.value = true
        pendingCheck = null
      }
    })()

    return pendingCheck
  }

  async function login(loginStr: string, password: string) {
    const res = await repos.auth.login(loginStr, password)
    const token = res.accessToken || res.token

    if (!token || res.user.role !== 'admin') {
      user.value = null
      await repos.auth.logout().catch(() => {})
      throw new Error('Доступ запрещён: требуется роль администратора')
    }

    setAdminSession(token, res.expiresIn)
    user.value = res.user
    isReady.value = true
  }

  async function logout() {
    user.value = null
    isReady.value = true
    await repos.auth.logout().catch(() => {})
  }

  return {
    user,
    isReady,
    checkAuth,
    login,
    logout,
    expireSession,
  }
})
