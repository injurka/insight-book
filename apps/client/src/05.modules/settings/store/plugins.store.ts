import type { CatalogPluginRecord, UploadProgress, UserPluginRecord } from '~/01.shared/types/models'
import { useMutation, useQuery } from '@pinia/colada'
import { useScopedMutation } from '~/01.shared/composables/use-scoped-mutation'
import { useToast } from '~/01.shared/composables/use-toast'
import { canUseOfflineFallback } from '~/01.shared/lib/offline-fallback'
import { captureQueryScope, queryKeys, scopedQueryKey } from '~/01.shared/lib/query-keys'
import { i18n } from '~/01.shared/locales/i18n'
import { pluginRegistry, usePluginHost } from '~/03.domain/plugin'
import { useRepos } from '~/03.domain/repositories'
import { useAuthStore } from '~/03.domain/session'

type PluginChange
  = | { kind: 'install', manifestUrl: string, pluginId?: string }
    | { kind: 'enable', manifestUrl: string, pluginId: string }
    | { kind: 'disable' | 'uninstall', pluginId: string }

function changeKey(change: PluginChange) {
  return change.kind === 'install' ? change.pluginId ?? change.manifestUrl : change.pluginId
}

function matchesChange(change: PluginChange, record?: UserPluginRecord) {
  if (change.kind === 'uninstall')
    return !record

  if ('manifestUrl' in change)
    return record?.isEnabled && record.manifestUrl === change.manifestUrl

  return record?.isEnabled === false
}

export const usePluginsStore = defineStore('settings-plugins', () => {
  const toast = useToast()
  const pluginManager = usePluginHost()
  const repos = useRepos()
  const authStore = useAuthStore()
  const t = i18n.global.t

  const isCatalogRequested = ref(false)
  const canInstallArbitraryPluginUrl = computed(() => import.meta.env.DEV || authStore.user?.role === 'admin')
  const unconfirmed = new Map<string, () => boolean>()

  async function readInstallations() {
    for (const [id, current] of unconfirmed) {
      if (!current())
        unconfirmed.delete(id)
    }

    if (!unconfirmed.size)
      return repos.plugin.getMyPlugins()

    // Both the write response and its immediate confirmation were lost.
    // Reconcile just those installations on the next authoritative read.
    const outstanding = [...unconfirmed]
    const records = await repos.plugin.getMyPlugins({ networkOnly: true })

    for (const [id, current] of outstanding) {
      if (!current() || unconfirmed.get(id) !== current)
        continue

      const record = records.find(item => item.pluginId === id)

      if (record?.isEnabled)
        await pluginManager.loadRemotePlugin(record.manifestUrl, id)
      else
        await pluginManager.uninstall(id)

      if (unconfirmed.get(id) === current)
        unconfirmed.delete(id)
    }

    return records
  }

  // --- QUERY: Установленные пользователем динамические плагины ---
  const {
    data: remotePluginsData,
    isLoading: isRemotePluginsLoading,
    refetch: refetchRemotePlugins,
  } = useQuery<UserPluginRecord[]>({
    key: () => scopedQueryKey(queryKeys.plugins.my),
    query: readInstallations,
  })
  const remotePlugins = computed(() => remotePluginsData.value ?? [])

  // --- QUERY: Мои загруженные в каталог плагины ---
  const {
    data: myUploadedPluginsData,
    isLoading: isMyUploadedPluginsLoading,
    error: myUploadedPluginsError,
    refetch: refetchMyUploadedPlugins,
  } = useQuery<CatalogPluginRecord[]>({
    key: () => scopedQueryKey(queryKeys.plugins.catalogMine),
    query: async () => repos.catalogPlugin.getMy(),
  })
  const myUploadedPlugins = computed(() => myUploadedPluginsData.value ?? [])

  // --- QUERY: Каталог одобренных плагинов (по запросу, при открытии модалки) ---
  const {
    data: catalogPluginsData,
    isLoading: isCatalogLoading,
    refetch: refetchCatalogPlugins,
  } = useQuery<CatalogPluginRecord[]>({
    key: queryKeys.plugins.catalogApproved,
    query: async () => repos.catalogPlugin.getApproved(),
    enabled: () => isCatalogRequested.value,
  })
  const catalogPlugins = computed(() => catalogPluginsData.value ?? [])

  function loadCatalog() {
    if (isCatalogRequested.value)
      refetchCatalogPlugins()
    else
      isCatalogRequested.value = true
  }

  function isCatalogPluginInstalled(record: CatalogPluginRecord) {
    return remotePlugins.value.some(p => p.pluginId === record.id || p.manifestUrl === record.manifestUrl)
  }

  async function save(change: PluginChange, pluginId: string) {
    if (change.kind === 'uninstall')
      return (await repos.plugin.uninstallPlugin(pluginId)).success

    const record = change.kind === 'install'
      ? await repos.plugin.installPlugin({ pluginId, manifestUrl: change.manifestUrl, isEnabled: true })
      : await repos.plugin.updatePlugin(pluginId, { isEnabled: change.kind === 'enable' })

    return matchesChange(change, record)
  }

  async function confirmChange(change: PluginChange, pluginId: string, isCurrent: () => boolean) {
    unconfirmed.delete(pluginId)

    try {
      if (!await save(change, pluginId))
        throw new Error(t('settings.plugins.changeFailed'))
    }
    catch (error) {
      // A lost response may follow a committed write. Only a fresh list can confirm it.
      if (!isCurrent() || !canUseOfflineFallback(error))
        throw error

      const records = await repos.plugin.getMyPlugins({ networkOnly: true }).catch((failure) => {
        if (isCurrent() && canUseOfflineFallback(failure))
          unconfirmed.set(pluginId, isCurrent)

        throw failure
      })

      if (!matchesChange(change, records.find(row => row.pluginId === pluginId)))
        throw error
    }
  }

  async function applyChange(change: PluginChange) {
    const isCurrent = captureQueryScope()

    if (!('manifestUrl' in change)) {
      await confirmChange(change, change.pluginId, isCurrent)

      if (isCurrent())
        await pluginManager.uninstall(change.pluginId)

      return
    }

    const previous = new Set(pluginRegistry.plugins)
    const loaded = await pluginManager.loadRemotePlugin(change.manifestUrl, change.pluginId)

    if (!isCurrent() || !loaded)
      throw new Error(t('settings.plugins.installFailed'))

    try {
      await confirmChange(change, loaded.id, isCurrent)
    }
    catch (error) {
      if (isCurrent() && !previous.has(loaded))
        await pluginManager.uninstall(loaded.id)

      throw error
    }

    return loaded.name
  }

  const { mutateAsync, isLoading: isInstallingPlugin } = useScopedMutation(applyChange, (name, change) => {
    if (change.kind === 'install')
      toast.success(t('settings.plugins.installSuccess', { name }))
    else if (change.kind === 'disable')
      toast.info(t('settings.plugins.disabled'))
    else
      toast.success(t(change.kind === 'enable' ? 'settings.plugins.enabled' : 'settings.plugins.uninstalled'))

    refetchRemotePlugins()
  })

  const pending = new Map<string, { kind: PluginChange['kind'], task: Promise<boolean> }>()

  function changePlugin(change: PluginChange) {
    const id = changeKey(change)
    const key = JSON.stringify(scopedQueryKey([id]))
    const previous = pending.get(key)

    if (previous?.kind === change.kind)
      return previous.task

    const task = runChange(change, previous?.task).finally(() => {
      if (pending.get(key)?.task === task)
        pending.delete(key)
    })
    pending.set(key, { kind: change.kind, task })

    return task
  }

  async function runChange(change: PluginChange, previous?: Promise<boolean>) {
    const isCurrent = captureQueryScope()

    if (previous)
      await previous

    if (!isCurrent())
      return false

    const finish = pluginManager.beginChange(changeKey(change))

    try {
      await mutateAsync(change)

      return isCurrent()
    }
    catch (error) {
      if (isCurrent()) {
        toast.error(error instanceof Error ? error.message : t('settings.plugins.changeFailed'))
        refetchRemotePlugins()
      }

      return false
    }
    finally {
      finish()
    }
  }

  async function installPluginByUrl(manifestUrl: string, options?: { fromApprovedCatalog?: boolean, pluginId?: string }): Promise<boolean> {
    if (!options?.fromApprovedCatalog && !canInstallArbitraryPluginUrl.value) {
      toast.error(t('settings.plugins.arbitraryUrlRestricted', 'Установка сторонних плагинов по произвольному URL доступна только администраторам'))

      return false
    }

    return changePlugin({ kind: 'install', manifestUrl, pluginId: options?.pluginId })
  }

  function toggleRemotePlugin({ pluginId, manifestUrl }: UserPluginRecord, enabled: boolean) {
    return changePlugin(enabled ? { kind: 'enable', pluginId, manifestUrl } : { kind: 'disable', pluginId })
  }

  function uninstallRemotePlugin(pluginId: string) {
    return changePlugin({ kind: 'uninstall', pluginId })
  }

  // --- MUTATION: Загрузка своего плагина в каталог ---
  const {
    mutateAsync: uploadPluginMutation,
    isLoading: isUploadingPlugin,
  } = useMutation({
    mutation: async (data: { file: File, pluginId?: string, onUploadProgress?: (progress: UploadProgress) => void }) =>
      repos.catalogPlugin.upload(data.file, data.pluginId, data.onUploadProgress),
    onSuccess() {
      toast.success(t('settings.uploadPluginSuccess', 'Плагин отправлен на рассмотрение'))
      refetchMyUploadedPlugins()
    },
    onError(err) {
      console.error('Failed to upload plugin:', err)
      const msg = err instanceof Error ? err.message : t('settings.uploadPluginFailed', 'Не удалось загрузить плагин')
      toast.error(msg)
    },
  })

  async function uploadPlugin(file: File, pluginId?: string, onUploadProgress?: (progress: UploadProgress) => void): Promise<boolean> {
    try {
      await uploadPluginMutation({ file, pluginId, onUploadProgress })

      return true
    }
    catch {
      return false
    }
  }

  // --- MUTATION: Удаление плагина из каталога ---
  const { mutateAsync: deleteCatalogPluginMutation } = useMutation({
    mutation: async ({ id, version }: { id: string, version?: string }) =>
      version ? repos.catalogPlugin.deleteVersion(id, version) : repos.catalogPlugin.delete(id),
    onSuccess() {
      toast.success(t('settings.catalogPluginDeleted', 'Плагин удалён из каталога'))
      refetchMyUploadedPlugins()

      if (isCatalogRequested.value)
        refetchCatalogPlugins()
    },
    onError(err) {
      console.error('Failed to delete catalog plugin:', err)
      toast.error(t('settings.catalogActionFailed', 'Не удалось выполнить действие'))
    },
  })

  async function deleteCatalogPlugin(id: string, version?: string) {
    try {
      await deleteCatalogPluginMutation({ id, version })
    }
    catch { }
  }

  return {
    remotePlugins,
    isRemotePluginsLoading,
    myUploadedPlugins,
    isMyUploadedPluginsLoading,
    myUploadedPluginsError,
    refreshMyUploadedPlugins: refetchMyUploadedPlugins,
    catalogPlugins,
    isCatalogLoading,
    isInstallingPlugin,
    isUploadingPlugin,
    canInstallArbitraryPluginUrl,
    loadCatalog,
    isCatalogPluginInstalled,
    installPluginByUrl,
    toggleRemotePlugin,
    uninstallRemotePlugin,
    uploadPlugin,
    deleteCatalogPlugin,
  }
})
