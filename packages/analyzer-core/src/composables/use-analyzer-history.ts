import { ref } from 'vue'

export interface StoredHistoryOptions {
  storageKey: string
  maxItems?: number
}

function readStoredHistory<TItem>(storageKey: string): TItem[] {
  if (typeof window === 'undefined')
    return []

  try {
    const raw = window.localStorage.getItem(storageKey)

    if (!raw)
      return []

    const parsed = JSON.parse(raw) as unknown

    return Array.isArray(parsed) ? parsed as TItem[] : []
  }
  catch {
    return []
  }
}

function writeStoredHistory<TItem>(storageKey: string, items: TItem[]): void {
  if (typeof window === 'undefined')
    return

  try {
    window.localStorage.setItem(storageKey, JSON.stringify(items))
  }
  catch {
    // Ignore storage quota errors
  }
}

export function useStoredAnalyzerHistory<TItem extends { id: string }>(options: StoredHistoryOptions) {
  const maxItems = options.maxItems ?? 25
  const historyItems = ref<TItem[]>(readStoredHistory<TItem>(options.storageKey))

  function upsertHistoryItem(newItem: TItem, shouldKeep: (existing: TItem) => boolean): void {
    const filtered = (historyItems.value as TItem[]).filter(shouldKeep)
    historyItems.value = [newItem, ...filtered].slice(0, maxItems) as typeof historyItems.value
    writeStoredHistory(options.storageKey, historyItems.value as TItem[])
  }

  function removeHistoryItem(id: string): void {
    historyItems.value = (historyItems.value as TItem[]).filter(item => item.id !== id) as typeof historyItems.value
    writeStoredHistory(options.storageKey, historyItems.value as TItem[])
  }

  function clearHistory(): void {
    historyItems.value = []
    writeStoredHistory(options.storageKey, [])
  }

  return {
    historyItems,
    upsertHistoryItem,
    removeHistoryItem,
    clearHistory,
  }
}
