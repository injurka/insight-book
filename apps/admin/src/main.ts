import { addCollection } from '@iconify/vue'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { defaultRepositories, REPOS_INJECTION_KEY } from '~/00.plugins/di'
import { setupAdminErrorTracking } from '~/00.plugins/sentry'
import { configureApi } from '~/01.shared/lib/api'
import { getAdminAccessToken } from '~/01.shared/lib/auth-session'
import router from '~/01.shared/lib/router'
import { useAuthStore } from '~/01.shared/store/auth.store'
import App from './app.vue'
import './assets/global.css'

function createAuthProviders() {
  return {
    getToken: () => getAdminAccessToken(),
    onUnauthorized: () => {
      const auth = useAuthStore()
      auth.expireSession()

      if (router.currentRoute.value.name !== 'login')
        void router.push({ name: 'login' })
    },
  }
}

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)
setupAdminErrorTracking(app, router)
app.provide(REPOS_INJECTION_KEY, defaultRepositories)

configureApi(createAuthProviders())

import('~/assets/icons-bundle.json').then((module) => {
  addCollection(module.default)
})

app.mount('#app')
