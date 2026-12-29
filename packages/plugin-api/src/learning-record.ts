import type { Ref } from 'vue'
import type { LearningApi } from './learning'
import { onScopeDispose, ref, watch } from 'vue'

interface JournalOptions<T> {
  id: string
  initial: () => T
  parse: (value: unknown) => T
  merge: (local: T, remote: T) => T
}

/**
 * The journal lives in the plugin activation scope so progress survives route changes.
 * Keep a local copy first. Reconcile optimistic revisions on resume and reconnect.
 */
export function useLearningRecord<T extends object>(api: LearningApi, options: JournalOptions<T>) {
  const data = ref(options.initial()) as Ref<T>
  const status = ref<'ready' | 'pending' | 'syncing' | 'error'>('ready')
  let controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let saving = false
  let revision = 0
  let local = ''
  let dirty = false
  let key = ''

  function persist() {
    try {
      localStorage.setItem(key, JSON.stringify({ revision, dirty, local }))
    }
    catch {
      status.value = 'error'
    }
  }

  function schedule(delay = 600) {
    clearTimeout(timer)

    if (key && !api.offline())
      timer = setTimeout(sync, delay)
  }

  function restore(scope: string | null) {
    controller.abort()
    controller = new AbortController()
    saving = false
    revision = 0
    dirty = false
    key = scope ? `learning-v1:${options.id}:${scope}` : ''
    let restored = options.initial()

    try {
      const row = key && JSON.parse(localStorage.getItem(key) || 'null')

      if (row) {
        restored = options.parse(JSON.parse(row.local))
        revision = Number(row.revision) || 0
        dirty = Boolean(row.dirty)
      }
    }
    catch {
      // Ignore a malformed snapshot and reload the authenticated server copy.
    }

    local = JSON.stringify(restored)
    data.value = restored
    status.value = dirty ? 'pending' : 'ready'
    schedule(0)
  }

  async function reconcile(signal: AbortSignal) {
    let remote = await api.load(signal)

    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted()

      if (remote.data && remote.revision !== revision) {
        const parsed = options.parse(JSON.parse(remote.data))
        const value = dirty ? options.merge(data.value, parsed) : parsed
        local = JSON.stringify(value)
        data.value = value
      }

      revision = remote.revision

      if (!dirty)
        break

      const sent = local
      const result = await api.save({ revision, data: sent }, signal)
      signal.throwIfAborted()

      if (result.saved) {
        revision = result.revision
        dirty = local !== sent
        break
      }

      remote = result
    }
  }

  async function sync() {
    if (!key || saving || api.offline())
      return

    saving = true
    status.value = 'syncing'
    const { signal } = controller

    try {
      await reconcile(signal)
      signal.throwIfAborted()
      status.value = dirty ? 'pending' : 'ready'
      persist()

      if (dirty)
        schedule(1500)
    }
    catch {
      if (!signal.aborted)
        status.value = 'error'
    }
    finally {
      if (!signal.aborted)
        saving = false
    }
  }

  watch(api.scope, restore, { immediate: true, flush: 'sync' })
  watch(data, (value) => {
    const next = JSON.stringify(value)

    if (!key || next === local)
      return

    local = next
    dirty = true
    status.value = 'pending'
    persist()
    schedule()
  }, { deep: true, flush: 'sync' })
  watch(api.offline, offline => !offline && schedule(0))

  const resume = () => {
    if (document.visibilityState === 'visible')
      schedule(0)
  }

  document.addEventListener('visibilitychange', resume)
  onScopeDispose(() => {
    controller.abort()
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', resume)
  })

  return { data, status, sync }
}
