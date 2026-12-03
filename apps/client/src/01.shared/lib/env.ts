/** Рантайм-конфиг, генерируется entrypoint'ом контейнера при запуске (/configs/app-config.js) */
interface AppRuntimeConfig {
  API_URL?: string
  CDN_URL?: string
}

const runtimeConfig = typeof window === 'undefined' ? undefined : (window as { __APP_CONFIG__?: AppRuntimeConfig }).__APP_CONFIG__

export const isTauriBuild = typeof __TAURI_BUILD__ !== 'undefined' && __TAURI_BUILD__

/** Приложение запущено внутри Tauri (десктоп или мобильное приложение) */
export const isTauri = typeof window !== 'undefined' && Boolean((window as { isTauri?: boolean }).isTauri
  || '__TAURI_INTERNALS__' in window
  || '__TAURI__' in window
  || '__TAURI_IPC__' in window
  || window.location.hostname === 'tauri.localhost'
  || window.location.protocol === 'tauri:'
  || isTauriBuild)

/** Мобильное устройство по User-Agent */
export const isMobile = typeof navigator !== 'undefined'
  && /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini|windows phone|windows mobile|kindle|silk|fennec|mobile|tablet/i.test(navigator.userAgent)

/** Мобильная сборка приложения (APK/iOS через Tauri) */
export const isMobileApp = isTauri && isMobile

/** Android-сборка приложения (Tauri Android APK) */
export const isAndroidApp = isTauri
  && typeof navigator !== 'undefined'
  && /android/i.test(navigator.userAgent)

/** Десктопная сборка приложения (Windows / Linux / macOS через Tauri) */
export const isDesktopTauri = isTauri && !isMobile

export const DEFAULT_API_URL = 'https://insight-book-api.limited-dissolve.ru'

function isLocalhost(url?: string | null): boolean {
  if (!url)
    return false

  try {
    const parsed = new URL(url)

    return parsed.hostname === 'localhost'
      || parsed.hostname === '127.0.0.1'
      || parsed.hostname === 'tauri.localhost'
  }
  catch {
    return url.includes('localhost') || url.includes('127.0.0.1') || url.includes('tauri.localhost')
  }
}

function isUsableTauriApiUrl(url?: string | null): url is string {
  if (!url || isLocalhost(url))
    return false

  try {
    const parsed = new URL(url)

    return parsed.protocol === 'https:'
      && (parsed.hostname === 'limited-dissolve.ru'
        || parsed.hostname.endsWith('.limited-dissolve.ru')
        || parsed.hostname === 'insight-book.ru'
        || parsed.hostname.endsWith('.insight-book.ru'))
  }
  catch {
    return false
  }
}

function resolveApiUrl(): string {
  const envApiUrl = import.meta.env.VITE_API_URL

  // 2. Внутри Tauri (десктоп или мобильное приложение):
  // Запросы к localhost недопустимы (на мобайле localhost - сам девайс, на tauri.localhost перехватывается WebView).
  // Поэтому при пустом, malformed или localhost-значении всегда используем продакшн API.
  if (isTauri) {
    const configuredApiUrl = runtimeConfig?.API_URL || envApiUrl

    if (isUsableTauriApiUrl(configuredApiUrl))
      return configuredApiUrl

    return DEFAULT_API_URL
  }

  // 1. Рантайм-конфиг контейнера (__APP_CONFIG__)
  if (runtimeConfig?.API_URL)
    return runtimeConfig.API_URL

  // В dev используем локальный proxy. Продакшн-клиент раздается отдельно от API.
  return envApiUrl || (import.meta.env.PROD ? DEFAULT_API_URL : '')
}

/** Базовый URL API: рантайм-конфиг → env при сборке → продакшн API или dev proxy */
export const API_URL = resolveApiUrl()

/** Абсолютный URL API-маршрута для переходов браузера и системного браузера Tauri. */
export function getApiEndpointUrl(path: `/${string}`): string {
  return new URL(path, new URL(API_URL || '/', window.location.origin)).toString()
}

/** Базовый URL CDN (Pull Zone) для раздачи загруженных файлов (манга, обложки, аватарки) */
export const CDN_URL = runtimeConfig?.CDN_URL || import.meta.env.VITE_CDN_URL || (isTauri ? 'https://cdn.insight-book.ru' : '')
