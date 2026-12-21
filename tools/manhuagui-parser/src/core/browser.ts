import type { Browser, Page } from 'puppeteer'
import { existsSync } from 'node:fs'
import process from 'node:process'
import puppeteer from 'puppeteer'

export async function launchBrowser(): Promise<{ browser: Browser, page: Page }> {
  const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH
    || (existsSync(await puppeteer.executablePath())
      ? undefined
      : Bun.which('google-chrome-stable') ?? Bun.which('google-chrome') ?? Bun.which('chromium') ?? undefined)

  const browser = await puppeteer.launch({
    executablePath,
    headless: true, // Поставьте false для визуальной отладки
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-web-security',
    ],
  })

  const page = await browser.newPage()

  // Внедряем скрытие признаков автоматизации (webdriver) до загрузки страницы
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false })
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] })
    // @ts-expect-error Chromium-specific property is absent from lib.dom.
    window.chrome = { runtime: {} }

    const originalQuery = window.navigator.permissions.query
    window.navigator.permissions.query = function (parameters) {
      return parameters.name === 'notifications'
        ? Promise.resolve({ state: Notification.permission } as PermissionStatus)
        : originalQuery.call(navigator.permissions, parameters)
    }
  })

  // Оставляем только языковой заголовок. Использование Sec-Fetch-* здесь
  // может заблокировать загрузку изображений (CDN прервет запрос)
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8',
  })

  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36')
  await page.setViewport({ width: 1280, height: 800 })
  await page.setBypassCSP(true)

  // Перехват запросов для ускорения (убрано блокирование object/media, на случай если ридеру они нужны)
  await page.setRequestInterception(true)
  page.on('request', (request) => {
    const type = request.resourceType()
    if (
      ['font'].includes(type)
      || request.url().includes('google-analytics')
      || request.url().includes('doubleclick')
    ) {
      request.abort()
    }
    else {
      request.continue()
    }
  })

  return { browser, page }
}
