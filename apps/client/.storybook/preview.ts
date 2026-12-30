import type { Preview } from '@storybook/vue3-vite'
import { setup } from '@storybook/vue3'
import { createI18n } from 'vue-i18n'
import en from '../src/01.shared/locales/en.json'

setup(app => app.use(createI18n({ legacy: false, locale: 'en', messages: { en } })))

const preview: Preview = {
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },

    a11y: {
      // 'todo' - show a11y violations in the test UI only
      // 'error' - fail CI on a11y violations
      // 'off' - skip a11y checks entirely
      test: 'todo',
    },
  },
  globalTypes: {
    theme: {
      description: 'Global theme for components',
      defaultValue: 'light',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: ['light', 'dark'],
        dynamicTitle: true,
      },
    },
  },
  decorators: [
    (story, context) => {
      document.documentElement.setAttribute('data-theme', context.globals.theme)

      return story()
    },
  ],
}

export default preview
