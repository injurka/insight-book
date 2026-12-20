import type { DialogueSession } from '../../../shared/types/dialogue'
import { getPluginApi } from '@injurka/insight-book-plugin-api'
import localforage from 'localforage'
import { ref } from 'vue'

export interface DialogueSummary {
  id: string
  title: string
  updatedAt: number
  messageCount: number
  targetLanguage: string
}

const storage = localforage.createInstance({
  name: 'insight_dialogue_trainer',
  storeName: 'sessions',
})

// Bind the instance once. A pending reply must never be written under a new login.
// Old unscoped records have no owner and are deliberately left untouched.
export function useDialogueStorage(scope = getPluginApi('dialogue-trainer')?.user.getStorageScope?.()) {
  const prefix = `v2:${encodeURIComponent(scope ?? '')}:`
  const summaries = `${prefix}summary:`
  const sessions = ref<DialogueSummary[]>([])
  const activeSessionId = ref<string | null>(null)
  const isLoaded = ref(false)
  const removed = new Set<string>()
  const transient = new Map<string, DialogueSession>()
  let writes = Promise.resolve()

  function enqueue(operation: () => Promise<void>) {
    writes = writes.then(operation).catch((err) => {
      console.warn('[DialogueTrainer] Failed to update IndexedDB:', err)
    })

    return writes
  }

  async function loadAllSessions() {
    try {
      if (!scope)
        return

      await writes
      const keys = (await storage.keys()).filter(key => key.startsWith(summaries))
      const results = await Promise.all(keys.map(key => storage.getItem<DialogueSummary>(key)))
      sessions.value = results.filter((item): item is DialogueSummary => !!item).sort((a, b) => b.updatedAt - a.updatedAt)
      const activeId = await storage.getItem<string>(`${prefix}active`)
      activeSessionId.value = sessions.value.find(s => s.id === activeId)?.id ?? sessions.value[0]?.id ?? null
    }
    catch (err) {
      console.warn('[DialogueTrainer] Failed to load sessions from IndexedDB:', err)
    }
    finally {
      isLoaded.value = true
    }
  }

  async function openSession(id: string) {
    await writes
    const session = transient.get(id) ?? (scope && await storage.getItem<DialogueSession>(`${prefix}session:${id}`))

    if (!session || removed.has(id))
      return null

    activeSessionId.value = id

    if (scope)
      await enqueue(async () => { await storage.setItem(`${prefix}active`, id) })

    return session
  }

  async function saveSession(session: DialogueSession) {
    const {
      id,
      title,
      updatedAt,
      settings,
      messages,
    } = session

    if (removed.has(id))
      return

    const summary = {
      id,
      title,
      updatedAt,
      targetLanguage: settings.targetLanguage,
      messageCount: messages.length,
    }
    const index = sessions.value.findIndex(s => s.id === id)

    if (index >= 0)
      sessions.value[index] = summary
    else
      sessions.value.unshift(summary)

    activeSessionId.value = id
    transient.set(id, session)

    if (!scope)
      return

    const snapshot: DialogueSession = JSON.parse(JSON.stringify(session))
    await enqueue(async () => {
      await storage.setItem(`${prefix}session:${id}`, snapshot)
      await storage.setItem(summaries + id, summary)
      await storage.setItem(`${prefix}active`, id)

      if (transient.get(id) === session)
        transient.delete(id)
    })
  }

  async function removeSession(id: string) {
    removed.add(id)
    transient.delete(id)
    sessions.value = sessions.value.filter(s => s.id !== id)

    if (activeSessionId.value === id)
      activeSessionId.value = sessions.value[0]?.id ?? null

    if (scope) {
      await enqueue(async () => {
        await storage.removeItem(summaries + id)
        await storage.removeItem(`${prefix}session:${id}`)

        if (await storage.getItem(`${prefix}active`) === id)
          await storage.removeItem(`${prefix}active`)
      })
    }
  }

  async function clearAllSessions() {
    for (const { id } of sessions.value)
      await removeSession(id)
  }

  return {
    sessions,
    activeSessionId,
    isLoaded,
    loadAllSessions,
    openSession,
    saveSession,
    removeSession,
    clearAllSessions,
  }
}
