import type { DictionaryWordSave, UserDictItem } from '~/01.shared/types/models'

export interface AppEvents {
  'DICTIONARY:REQUEST_REMOVE_WORD': Pick<UserDictItem, 'word' | 'language'>
  'DICTIONARY:WORD_SAVED': DictionaryWordSave
  'DICTIONARY:WORD_REMOVED': Pick<UserDictItem, 'word' | 'language'>
}

export class AppEventBus {
  private listeners = new Map<keyof AppEvents, Set<(data: never) => void>>()

  on<K extends keyof AppEvents>(event: K, callback: (data: AppEvents[K]) => void, signal?: AbortSignal) {
    if (signal?.aborted)
      return

    if (!this.listeners.has(event))
      this.listeners.set(event, new Set())

    this.listeners.get(event)!.add(callback as (data: never) => void)
    signal?.addEventListener('abort', () => this.off(event, callback), { once: true })
  }

  off<K extends keyof AppEvents>(event: K, callback: (data: AppEvents[K]) => void) {
    const set = this.listeners.get(event)

    if (set) {
      set.delete(callback as (data: never) => void)

      if (set.size === 0)
        this.listeners.delete(event)
    }
  }

  emit<K extends keyof AppEvents>(event: K, data: AppEvents[K]) {
    const set = this.listeners.get(event)

    if (set) {
      set.forEach((cb) => {
        try {
          Promise.resolve(cb(data as never)).catch(err => console.error(`[App Event Bus] Error in listener for event "${String(event)}":`, err))
        }
        catch (err) {
          console.error(`[App Event Bus] Error in listener for event "${String(event)}":`, err)
        }
      })
    }
  }

  clear() {
    this.listeners.clear()
  }
}

export const appEventBus = new AppEventBus()
