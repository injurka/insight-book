import type { UnlistenFn } from '@tauri-apps/api/event'
import type { DownloadEvent, Update } from '@tauri-apps/plugin-updater'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { defineStore } from 'pinia'
import { isAndroidApp, isDesktopTauri, isTauri } from '~/01.shared/lib/env'
import { openExternalUrl } from '~/01.shared/lib/opener'
import { i18n } from '~/01.shared/locales/i18n'
import { useToastStore } from '~/01.shared/notifications/toast.store'

const GITHUB_REPO = 'injurka/insight-book'
export const API_GITHUB_RELEASES_LATEST = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`

const SHA256_HEX_RE = /\b[a-f0-9]{64}\b/i

export interface DownloadProgressPayload {
  downloaded: number
  total: number | null
  percentage: number
  done: boolean
  path?: string | null
}

export interface AppUpdateState {
  hasUpdate: boolean
  latestVersion: string | null
  apkUrl: string | null
  apkSha256: string | null
  releaseUrl: string
  isDownloading: boolean
  downloadProgress: number
  downloadedBytes: number
  totalBytes: number | null
  downloadedFilePath: string | null
  downloadError: string | null
}

interface ReleaseAsset {
  name?: string
  browser_download_url?: string
  digest?: string | null
}

interface GitHubReleaseResponse {
  tag_name?: string
  html_url?: string
  body?: string | null
  assets?: ReleaseAsset[]
}

interface ParsedUpdateInfo {
  version: string
  apkUrl: string | null
  apkSha256: string | null
  releaseUrl: string
}

let unlistenProgress: UnlistenFn | null = null
let pendingDesktopUpdate: Update | null = null

function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.replace(/^v/, '').split('.').map(Number)
  const parts2 = v2.replace(/^v/, '').split('.').map(Number)

  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const p1 = parts1[i] || 0
    const p2 = parts2[i] || 0

    if (p1 > p2)
      return 1

    if (p1 < p2)
      return -1
  }

  return 0
}

function getCurrentAppVersion(): string {
  if (typeof __APP_VERSION__ !== 'undefined')
    return __APP_VERSION__

  return '0.0.0'
}

function shouldUpdate(tag: string, currentVersion: string): boolean {
  const cleanLatest = tag.replace(/^\D*/, '')

  if (!cleanLatest)
    return false

  return compareVersions(cleanLatest, currentVersion) > 0
}

function findApkAsset(assets?: ReleaseAsset[]): ReleaseAsset | undefined {
  return assets?.find(asset =>
    typeof asset.name === 'string' && asset.name.endsWith('.apk'))
}

function extractSha256FromText(value?: string | null): string | null {
  if (!value)
    return null

  const match = value.match(SHA256_HEX_RE)

  return match ? match[0].toLowerCase() : null
}

function extractApkSha256(apkAsset: ReleaseAsset | undefined, body?: string | null): string | null {
  const fromDigest = extractSha256FromText(apkAsset?.digest)

  if (fromDigest)
    return fromDigest

  if (!body || !apkAsset?.name)
    return null

  const lineWithAsset = body.split('\n').find(line => line.includes(apkAsset.name!))

  return extractSha256FromText(lineWithAsset)
}

function parseUpdateInfo(release: GitHubReleaseResponse): ParsedUpdateInfo | null {
  const tag = release.tag_name || ''

  if (!shouldUpdate(tag, getCurrentAppVersion()))
    return null

  const apkAsset = findApkAsset(release.assets)

  return {
    version: tag.replace(/^\D*/, ''),
    apkUrl: apkAsset?.browser_download_url ?? null,
    apkSha256: extractApkSha256(apkAsset, release.body),
    releaseUrl: release.html_url || GITHUB_RELEASES_PAGE,
  }
}

async function fetchLatestRelease(): Promise<GitHubReleaseResponse | null> {
  const response = await fetch(API_GITHUB_RELEASES_LATEST)

  if (!response.ok)
    return null

  return (await response.json()) as GitHubReleaseResponse
}

async function checkSignedDesktopUpdate(): Promise<Update | null> {
  const { check } = await import('@tauri-apps/plugin-updater')

  return await check()
}

async function relaunchDesktopApp(): Promise<void> {
  const { relaunch } = await import('@tauri-apps/plugin-process')
  await relaunch()
}

export const useAppUpdateStore = defineStore('appUpdate', {
  state: (): AppUpdateState => ({
    hasUpdate: false,
    latestVersion: null,
    apkUrl: null,
    apkSha256: null,
    releaseUrl: GITHUB_RELEASES_PAGE,
    isDownloading: false,
    downloadProgress: 0,
    downloadedBytes: 0,
    totalBytes: null,
    downloadedFilePath: null,
    downloadError: null,
  }),

  actions: {
    async checkDesktopSignedUpdates(): Promise<boolean> {
      try {
        const desktopUpdate = await checkSignedDesktopUpdate()

        if (!desktopUpdate)
          return false

        pendingDesktopUpdate = desktopUpdate
        this.hasUpdate = true
        this.latestVersion = desktopUpdate.version.replace(/^v/, '')
        this.apkUrl = null
        this.apkSha256 = null
        this.releaseUrl = GITHUB_RELEASES_PAGE

        return true
      }
      catch (err) {
        console.warn('[AppUpdate] Signed Desktop updater check failed, falling back to GitHub releases:', err)
        pendingDesktopUpdate = null

        return false
      }
    },

    applyReleaseUpdate(updateInfo: ParsedUpdateInfo) {
      this.hasUpdate = true
      this.latestVersion = updateInfo.version
      this.apkUrl = isAndroidApp ? updateInfo.apkUrl : null
      this.apkSha256 = isAndroidApp ? updateInfo.apkSha256 : null
      this.releaseUrl = updateInfo.releaseUrl
    },

    async checkForUpdates(silent = true): Promise<boolean> {
      if (silent && !isTauri)
        return false

      if (isDesktopTauri && await this.checkDesktopSignedUpdates())
        return true

      try {
        const latestRelease = await fetchLatestRelease()
        const updateInfo = latestRelease ? parseUpdateInfo(latestRelease) : null

        if (!updateInfo)
          return false

        this.applyReleaseUpdate(updateInfo)

        return true
      }
      catch (e) {
        if (!silent)
          throw e

        console.error('[AppUpdate] Ошибка при проверке обновлений:', e)

        return false
      }
    },

    async startUpdate() {
      if (isDesktopTauri && pendingDesktopUpdate) {
        await this.downloadDesktopUpdate()

        return
      }

      if (isAndroidApp && this.apkUrl) {
        await this.downloadUpdateInApp()

        return
      }

      const url = isAndroidApp ? (this.apkUrl || this.releaseUrl) : this.releaseUrl

      if (!url) {
        this.closePrompt()

        return
      }

      const toastStore = useToastStore()
      toastStore.info(i18n.global.t('appUpdate.openDownloadToast'))
      await openExternalUrl(url)
    },

    async downloadDesktopUpdate() {
      if (!pendingDesktopUpdate)
        return

      const toastStore = useToastStore()
      this.isDownloading = true
      this.downloadProgress = 0
      this.downloadedBytes = 0
      this.totalBytes = null
      this.downloadError = null
      this.downloadedFilePath = null

      try {
        await pendingDesktopUpdate.downloadAndInstall((event: DownloadEvent) => {
          if (event.event === 'Started') {
            this.totalBytes = event.data.contentLength ?? null
          }
          else if (event.event === 'Progress') {
            this.downloadedBytes += event.data.chunkLength

            if (this.totalBytes && this.totalBytes > 0)
              this.downloadProgress = Math.min(100, Math.round((this.downloadedBytes / this.totalBytes) * 100))
          }
          else if (event.event === 'Finished') {
            this.downloadProgress = 100
          }
        })

        this.isDownloading = false
        this.downloadProgress = 100
        pendingDesktopUpdate = null
        toastStore.success(i18n.global.t('appUpdate.downloadedToast'))
        await relaunchDesktopApp()
      }
      catch (err: unknown) {
        console.error('[AppUpdate] Ошибка при установке обновления Desktop:', err)
        this.isDownloading = false
        this.downloadError = typeof err === 'string' ? err : ((err as Error)?.message || i18n.global.t('appUpdate.downloadFailed'))
        toastStore.error(i18n.global.t('appUpdate.downloadErrorToast', { error: this.downloadError }))
      }
    },

    async downloadUpdateInApp() {
      if (!isAndroidApp || !this.apkUrl || this.isDownloading)
        return

      const toastStore = useToastStore()
      this.isDownloading = true
      this.downloadProgress = 0
      this.downloadedBytes = 0
      this.totalBytes = null
      this.downloadError = null
      this.downloadedFilePath = null

      try {
        if (unlistenProgress) {
          unlistenProgress()
          unlistenProgress = null
        }

        unlistenProgress = await listen<DownloadProgressPayload>('app-update://progress', (event) => {
          const payload = event.payload
          this.downloadedBytes = payload.downloaded
          this.totalBytes = payload.total
          this.downloadProgress = payload.done ? 100 : Math.min(99, Math.round(payload.percentage))

          if (payload.done && payload.path) {
            this.downloadedFilePath = payload.path
            this.downloadProgress = 100
          }
        })

        const filePath = await invoke<string>('download_app_update', {
          url: this.apkUrl,
          expectedSha256: this.apkSha256,
        })

        this.downloadedFilePath = filePath
        this.downloadProgress = 100
        this.isDownloading = false

        toastStore.success(i18n.global.t('appUpdate.downloadedToast'))
        await this.installApk()
      }
      catch (err: unknown) {
        console.error('[AppUpdate] Ошибка при загрузке обновления:', err)
        this.isDownloading = false
        this.downloadError = typeof err === 'string' ? err : ((err as Error)?.message || i18n.global.t('appUpdate.downloadFailed'))
        toastStore.error(i18n.global.t('appUpdate.downloadErrorToast', { error: this.downloadError }))
      }
      finally {
        if (unlistenProgress) {
          unlistenProgress()
          unlistenProgress = null
        }
      }
    },

    async installApk() {
      if (!isAndroidApp || !this.downloadedFilePath)
        return

      const toastStore = useToastStore()

      try {
        await invoke('open_downloaded_apk')
      }
      catch (e: unknown) {
        console.error('[AppUpdate] Ошибка открытия локального установщика APK:', e)
        toastStore.error(i18n.global.t('appUpdate.installOpenFailedToast'))
      }
    },

    async openExternalRelease() {
      const url = isAndroidApp ? (this.apkUrl || this.releaseUrl) : this.releaseUrl

      if (url)
        await openExternalUrl(url)
    },

    closePrompt() {
      this.hasUpdate = false
    },
  },
})
