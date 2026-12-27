import { addCollection } from '@iconify/vue'
import { bootstrap } from '~/08.app/bootstrap/bootstrap'
import App from './app.vue'
import '@injurka/insight-book-theme/styles/theme-variables.css'
import '~/assets/scss/global.scss'
import '~/assets/scss/normalize.scss'

function handleBootstrapFailure(err: unknown) {
  console.error('[bootstrap] Application startup failed:', err)
  const preloader = document.getElementById('app-preloader')

  if (!preloader)
    return

  const errorPanel = document.createElement('div')
  errorPanel.className = 'bootstrap-error'

  const message = document.createElement('p')
  message.textContent = 'Не удалось открыть InsightBook. Проверьте подключение и попробуйте ещё раз.'

  const retryButton = document.createElement('button')
  retryButton.type = 'button'
  retryButton.textContent = 'Обновить приложение'
  retryButton.addEventListener('click', () => window.location.reload())

  errorPanel.append(message, retryButton)
  preloader.replaceChildren(errorPanel)
}

void bootstrap(App).catch(handleBootstrapFailure)

// Предзагрузка иконочного бандла Iconify
import('~/assets/icons-bundle.json').then((module) => {
  addCollection(module.default)
})
