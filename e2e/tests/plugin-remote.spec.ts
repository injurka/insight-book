import { fileURLToPath } from 'node:url'
import { expect, test } from '../fixtures'

const dist = new URL('../../packages/plugin-reading-insights/dist/', import.meta.url)

test('the standalone Reading Insights remote opens and closes chapter practice', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())

    if (url.origin !== 'https://plugin.test')
      return route.abort()

    if (url.pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' })

    if (!/^\/(?:manifest\.json|remoteEntry\.js|assets\/[\w.-]+\.(?:js|css))$/.test(url.pathname))
      return route.abort()

    return route.fulfill({ path: fileURLToPath(new URL(url.pathname.slice(1), dist)) })
  })

  await page.goto('https://plugin.test/')
  const stop = await page.evaluateHandle(async () => {
    const manifest = await (await fetch('/manifest.json')).json()
    const entry = await import(manifest.entryUrl)
    const runtime = await entry.init({})
    const factory = await entry.get('./Plugin')
    const plugin = factory().default
    const vue = (await runtime.loadShare('vue'))()
    const i18n = (await runtime.loadShare('vue-i18n'))()
    const widgets = new Map()
    let messages: object = {}
    const host = {
      learning: { scope: () => null, offline: () => true, registerProvider() {} },
      addNavigationItem() {},
      registerTranslations(labels: { en: object }) {
        messages = { en: { plugins: { [manifest.id]: labels.en } } }
      },
      registerUIWidget: (_slot: string, id: string, component: object) => widgets.set(id, component),
      unregisterUIWidget: (id: string) => widgets.delete(id),
    }

    await plugin.activate(host)
    const book = { id: 5, language: 'en', title: 'Book', totalPages: 1 }
    const app = vue.createApp({
      render: () => [
        vue.h(widgets.get('insights-action')),
        vue.h(widgets.get('insights-practice'), { book, page: 1 }),
      ],
    })
    app.use(i18n.createI18n({ legacy: false, locale: 'en', messages }))
    app.mount('#app')

    return async () => {
      app.unmount()
      await plugin.deactivate(host)

      return widgets.size
    }
  })

  try {
    const name = 'Prepare for this chapter'
    const dialog = page.getByRole('dialog', { name })
    await page.getByRole('button', { name }).click()
    await expect(dialog.getByRole('status')).toContainText('No text to assess yet')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toBeHidden()
  }
  finally {
    expect(await stop.evaluate(deactivate => deactivate())).toBe(0)
  }

  expect(errors).toEqual([])
})
