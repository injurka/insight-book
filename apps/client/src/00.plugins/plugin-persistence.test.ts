import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { createMockPluginContext } from '../../../../packages/plugin-api/src/testing/mock-context'
import { useDialogueStorage } from '../../../../packages/plugin-dialogue-trainer/src/modules/dialogue-trainer/composables/use-dialogue-storage'
import { useGrammarSrs } from '../../../../packages/plugin-grammar-rules/src/modules/grammar-rules/composables/use-grammar-srs'
import { useScrollStudyStore } from '../../../../packages/plugin-scroll-study/src/modules/scroll-study/model/scroll-study.store'
import 'fake-indexeddb/auto'

it('isolates session bodies, indexes and deletion across accounts on the same device', async () => {
  const a = useDialogueStorage('A')
  const b = useDialogueStorage('B')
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

it('uses a valid grade for real scrolls, skips samples and allows retry after rejection', async () => {
  setActivePinia(createPinia())
  const store = useScrollStudyStore()
  const api = createMockPluginContext().context.api!
  await expect(Reflect.apply(api.dictionary.submitGrade, null, [1, 5])).rejects.toThrow()
  const submit = vi.spyOn(api.dictionary, 'submitGrade').mockRejectedValueOnce(new Error('offline'))
  store.setApiFacade(api)
  store.isFinished = true
  await store.saveGrade()
  expect(submit).not.toHaveBeenCalled()
  store.currentDictWordId = 7
  await store.saveGrade()
  expect(store.gradeStatus).toBe('failed')
  await store.saveGrade()
  await store.saveGrade()
  expect(submit).toHaveBeenCalledTimes(2)
  expect(submit).toHaveBeenCalledWith(7, 3)
  expect(store.gradeStatus).toBe('saved')
})
