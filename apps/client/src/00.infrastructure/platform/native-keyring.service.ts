import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '~/01.shared/lib/env'

export interface NativeKeyringAdapter {
  store: (refreshToken: string) => Promise<void>
  load: () => Promise<string | null>
  clear: () => Promise<void>
}

const defaultAdapter: NativeKeyringAdapter = {
  async store(refreshToken: string) {
    if (!isTauri)
      return

    await invoke('auth_store_refresh_token', { token: refreshToken })
  },
  async load() {
    if (!isTauri)
      return null

    const value = await invoke<string | null>('auth_load_refresh_token')

    return typeof value === 'string' && value.trim().length > 0 ? value : null
  },
  async clear() {
    if (!isTauri)
      return

    await invoke('auth_clear_refresh_token')
  },
}

let activeAdapter: NativeKeyringAdapter = defaultAdapter
let pendingWrite = Promise.resolve()

function writeSecret(write: () => Promise<void>): Promise<void> {
  const result = pendingWrite.then(write)
  pendingWrite = result.catch(() => {})

  return result
}

export function configureNativeKeyring(adapter: NativeKeyringAdapter | null): void {
  activeAdapter = adapter ?? defaultAdapter
}

export function storeNativeRefreshToken(refreshToken: string): Promise<void> {
  const adapter = activeAdapter

  return writeSecret(() => adapter.store(refreshToken))
}

export function loadNativeRefreshToken(): Promise<string | null> {
  const adapter = activeAdapter

  return pendingWrite.then(() => adapter.load())
}

export function clearNativeRefreshToken(): Promise<void> {
  const adapter = activeAdapter

  return writeSecret(() => adapter.clear())
}
