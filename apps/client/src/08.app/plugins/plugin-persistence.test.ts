import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { createMockPluginContext } from '../../../../../packages/plugin-api/src/testing/mock-context'
import { useGrammarSrs } from '../../../../../packages/plugin-grammar-rules/src/modules/grammar-rules/composables/use-grammar-srs'
import 'fake-indexeddb/auto'

const { useDialogueStorage } = await import('../../../../../packages/plugin-dialogue-trainer/src/modules/dialogue-trainer/composables/use-dialogue-storage')

const session = {
  id: 'one',
  title: 'Private',
  createdAt: 1,
  updatedAt: 1,
  messages: [{ id: 'msg', content: 'hello', role: 'user' as const, timestamp: 1 }],
  settings: {
    targetLanguage: 'en' as const,
    difficulty: 'adaptive' as const,
    topic: '',
    style: 'adaptive' as const,
    autoPlayAudio: false,
    autoExpandTranslations: false,
    autoExpandTranscriptions: false,
  },
}

async function seedUnscoped() {
  const request = indexedDB.open('insight_dialogue_trainer')

  return new Promise<void>((resolve, reject) => {
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const connection = request.result
      const tx = connection.transaction('sessions', 'readwrite')
      tx.objectStore('sessions').put([session], 'insight_dialogue_trainer_sessions')
      tx.oncomplete = () => {
        connection.close()
        resolve()
      }
      tx.onabort = () => reject(tx.error)
    }
  })
}

it('isolates session bodies, indexes and deletion across accounts on the same device', async () => {
  const a = useDialogueStorage('A')
  const b = useDialogueStorage('B')
  await a.saveSession(session)
  await b.loadAllSessions()
  expect(b.sessions.value).toEqual([])
  expect(await b.openSession('one')).toBeNull()
  await b.saveSession({ ...session, title: 'B' })
  await b.clearAllSessions()
  const reload = useDialogueStorage('A')
  await reload.loadAllSessions()
  expect(reload.sessions.value[0]).toMatchObject({ title: 'Private', messageCount: 1 })
  expect(reload.sessions.value[0]).not.toHaveProperty('messages')
  expect(await reload.openSession('one')).toEqual(session)
  await reload.clearAllSessions()
})

it('assigns old sessions only to an explicit owner and never restores deleted sessions', async () => {
  const owner = useDialogueStorage('owner')
  await owner.loadAllSessions()
  await seedUnscoped()
  await owner.loadAllSessions()
  expect(owner.sessions.value).toHaveLength(0)
  localStorage.setItem('insight_legacy_plugin_owner', 'owner')

  try {
    await owner.loadAllSessions()
    expect(await owner.openSession(session.id)).toEqual(session)
    await owner.clearAllSessions()
    await owner.loadAllSessions()
    expect(owner.sessions.value).toHaveLength(0)
    localStorage.setItem('insight_legacy_plugin_owner', 'another')
    const another = useDialogueStorage('another')
    await another.loadAllSessions()
    expect(another.sessions.value).toHaveLength(0)
  }
  finally {
    localStorage.removeItem('insight_legacy_plugin_owner')
  }
})

it('writes the same payload with one or a thousand conversations', async () => {
  const store = useDialogueStorage('large')
  await store.saveSession(session)
  const updated = { ...session, messages: [...session.messages, { ...session.messages[0], id: 'next' }] }
  async function measure() {
    const puts = vi.spyOn(IDBObjectStore.prototype, 'put')

    try {
      await store.saveSession(updated)
      expect(puts).toHaveBeenCalledTimes(3)

      return new TextEncoder().encode(JSON.stringify(puts.mock.calls)).length
    }
    finally {
      puts.mockRestore()
    }
  }
  const bytes = await measure()

  for (let i = 1; i < 1000; i++) {
    await store.saveSession({ ...session, id: String(i) })
  }

  expect(store.sessions.value).toHaveLength(1000)
  expect(await measure()).toBe(bytes)
})

it('rejects invalid review grades in the plugin sandbox', async () => {
  const { dictionary } = createMockPluginContext().context.api!

  for (const grade of [0, 1.5, 5, Number.NaN]) {
    await expect(Reflect.apply(dictionary.submitGrade, dictionary, [1, grade])).rejects.toThrow(RangeError)
    await expect(Reflect.apply(dictionary.updateWordStats, dictionary, [1, grade])).rejects.toThrow(RangeError)
  }

  await expect(dictionary.submitGrade(1, 3)).resolves.toBeUndefined()
})

it('keeps SRS private and refreshes the due list at the deadline in an open tab', () => {
  vi.useFakeTimers()
  const scope = effectScope()

  try {
    scope.run(() => {
      const rules = ref([{
        id: 'r',
        title: 'R',
        level: 'a1',
        category: '',
        tags: [],
        description: '',
        examples: [],
      }])
      const srs = useGrammarSrs(rules, ref('en'), 'A')
      srs.recordRuleResult('r', true)
      const key = 'plugin_grammar_rules_srs_v1'
      localStorage.setItem(key, localStorage.getItem(`${key}:A`)!)
      localStorage.setItem('insight_legacy_plugin_owner', 'C')
      expect(useGrammarSrs(rules, ref('en'), 'B').getRuleSrs('r').totalAttempts).toBe(0)
      expect(useGrammarSrs(rules, ref('en'), 'C').getRuleSrs('r').totalAttempts).toBe(1)
      localStorage.setItem('insight_legacy_plugin_owner', 'B')
      expect(srs.rulesDueForReview.value).toHaveLength(0)
      expect(useGrammarSrs(rules, ref('en'), 'B').getRuleSrs('r').totalAttempts).toBe(0)
      expect(useGrammarSrs(rules, ref('en'), 'A').getRuleSrs('r').totalAttempts).toBe(1)
      vi.advanceTimersByTime(2 * 86400_000)
      expect(srs.rulesDueForReview.value).toHaveLength(1)
    })
  }
  finally {
    scope.stop()
    vi.useRealTimers()
    localStorage.clear()
  }
})
