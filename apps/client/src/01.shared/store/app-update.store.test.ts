import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  openExternalUrl: vi.fn(),
  updaterCheck: vi.fn(),
  relaunch: vi.fn(),
  env: {
    isTauri: true,
    isAndroidApp: false,
    isDesktopTauri: true,
  },
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: mocks.listen,
}))

vi.mock('@tauri-apps/plugin-updater', () => ({
  check: mocks.updaterCheck,
}))

vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: mocks.relaunch,
}))

vi.mock('~/01.shared/lib/opener', () => ({
  openExternalUrl: mocks.openExternalUrl,
}))

vi.mock('~/01.shared/lib/env', () => ({
  get isTauri() {
    return mocks.env.isTauri
  },
  get isAndroidApp() {
    return mocks.env.isAndroidApp
  },
  get isDesktopTauri() {
    return mocks.env.isDesktopTauri
  },
}))

describe('appUpdate store — Desktop signed updater & Android APK hardening', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.env.isTauri = true
    mocks.env.isAndroidApp = false
    mocks.env.isDesktopTauri = true
    mocks.listen.mockResolvedValue(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses signed @tauri-apps/plugin-updater + relaunch on Desktop and never downloads APK', async () => {
    const downloadAndInstall = vi.fn(async (onEvent?: (ev: { event: string, data?: Record<string, number> }) => void) => {
      onEvent?.({ event: 'Started', data: { contentLength: 200 } })
      onEvent?.({ event: 'Progress', data: { chunkLength: 100 } })
      onEvent?.({ event: 'Progress', data: { chunkLength: 100 } })
      onEvent?.({ event: 'Finished' })
    })
    mocks.updaterCheck.mockResolvedValueOnce({
      version: 'v9.9.9',
      downloadAndInstall,
    })

    const { useAppUpdateStore } = await import('./app-update.store')
    const store = useAppUpdateStore()

    expect(await store.checkForUpdates(true)).toBe(true)
    expect(store.hasUpdate).toBe(true)
    expect(store.latestVersion).toBe('9.9.9')
    expect(store.apkUrl).toBeNull()

    await store.startUpdate()

    expect(downloadAndInstall).toHaveBeenCalledOnce()
    expect(mocks.relaunch).toHaveBeenCalledOnce()
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(store.downloadProgress).toBe(100)
    expect(store.downloadedBytes).toBe(200)
  })

  it('falls back to opening GitHub release page on Desktop (never downloads APK)', async () => {
    mocks.updaterCheck.mockRejectedValueOnce(new Error('latest.json missing'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      tag_name: 'v9.8.0',
      html_url: 'https://github.com/injurka/insight-book/releases/tag/v9.8.0',
      assets: [
        {
          name: 'insight-book-v9.8.0.apk',
          browser_download_url: 'https://github.com/injurka/insight-book/releases/download/v9.8.0/insight-book-v9.8.0.apk',
        },
      ],
    }), { status: 200 })))

    const { useAppUpdateStore } = await import('./app-update.store')
    const store = useAppUpdateStore()

    expect(await store.checkForUpdates(true)).toBe(true)
    expect(store.apkUrl).toBeNull()

    await store.startUpdate()

    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.openExternalUrl).toHaveBeenCalledWith('https://github.com/injurka/insight-book/releases/tag/v9.8.0')
  })

  it('extracts APK URL + SHA-256 on Android and calls hardened Rust commands without filename/path args', async () => {
    mocks.env.isAndroidApp = true
    mocks.env.isDesktopTauri = false

    const sha = 'a'.repeat(64)
    const apkUrl = 'https://github.com/injurka/insight-book/releases/download/v9.9.0/insight-book-v9.9.0.apk'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      tag_name: 'v9.9.0',
      html_url: 'https://github.com/injurka/insight-book/releases/tag/v9.9.0',
      assets: [
        {
          name: 'insight-book-v9.9.0.apk',
          browser_download_url: apkUrl,
          digest: `sha256:${sha}`,
        },
      ],
    }), { status: 200 })))
    mocks.invoke.mockResolvedValueOnce('/data/user/0/ru.insightbook.insightbook/cache/updates/update.apk')
    mocks.invoke.mockResolvedValueOnce(undefined)

    const { useAppUpdateStore } = await import('./app-update.store')
    const store = useAppUpdateStore()

    expect(await store.checkForUpdates(true)).toBe(true)
    expect(store.apkUrl).toBe(apkUrl)
    expect(store.apkSha256).toBe(sha)

    await store.startUpdate()

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'download_app_update', {
      url: apkUrl,
      expectedSha256: sha,
    })
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'open_downloaded_apk')
  })
})
