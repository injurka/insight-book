import type { LearningApi } from '@injurka/insight-book-plugin-api'
import type { Router } from 'vue-router'
import { useLearningRecord } from '@injurka/insight-book-plugin-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { createLearningHub } from './learning'

vi.mock('~/01.shared/repositories/learning.repository', () => ({ learningRepository: {}, learningScope: () => 'u1' }))
vi.mock('~/01.shared/store/network.store', () => ({ useNetworkStore: () => ({ effectiveOffline: false }) }))

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

describe('learning integrations', () => {
  const router = { push: vi.fn() } as unknown as Router

  it('unregisters providers and listeners independently when plugins are disabled', () => {
    const hub = createLearningHub()
    const today = hub.forPlugin('today', router)
    const source = hub.forPlugin('reading-insights', router)
    const listener = vi.fn()
    today.onProgress(listener)
    source.registerProvider({ getTasks: () => [], startTask: () => {} })
    expect(today.providers().has('reading-insights')).toBe(true)
    source.report('chapter', 'en', 'moon')
    expect(listener).toHaveBeenCalledWith({ provider: 'reading-insights', task: 'chapter', language: 'en', item: 'moon' })
    hub.remove('reading-insights')
    expect(today.providers().size).toBe(0)
    const grammar = hub.forPlugin('grammar-rules', router)
    grammar.report('rules', 'en', 'r1')
    expect(listener).toHaveBeenCalledTimes(2)
    hub.remove('today')
    grammar.report('rules', 'en', 'r2')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  function setup() {
    vi.useFakeTimers()
    const scope = effectScope()
    const user = ref('u1')
    const offline = ref(true)
    const load = vi.fn<LearningApi['load']>().mockResolvedValue({ revision: 0, data: '' })
    const save = vi.fn<LearningApi['save']>().mockImplementation(async record => ({ ...record, revision: record.revision + 1, saved: true }))
    const api = {
      ...createLearningHub().forPlugin('today', router),
      scope: () => user.value,
      offline: () => offline.value,
      load,
      save,
    }
    const record = scope.run(() => useLearningRecord(api, {
      id: 'today',
      initial: () => ({ count: 0 }),
      parse: value => value as { count: number },
      merge: (a, b) => ({ count: Math.max(a.count, b.count) }),
    }))!

    return {
      scope,
      user,
      offline,
      load,
      save,
      ...record,
    }
  }

  it('persists offline edits per user, retries a conflicting revision and stops on unload', async () => {
    const record = setup()
    record.data.value.count = 3
    record.user.value = 'u2'
    expect(record.data.value.count).toBe(0)
    record.user.value = 'u1'
    expect(record.data.value.count).toBe(3)
    expect(record.save).not.toHaveBeenCalled()
    record.save.mockResolvedValueOnce({ revision: 1, data: '{"count":5}', saved: false })
    record.offline.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(1)
    expect(record.save).toHaveBeenLastCalledWith({ revision: 1, data: '{"count":5}' }, expect.any(AbortSignal))
    expect(record.data.value.count).toBe(5)
    expect(record.status.value).toBe('ready')
    record.data.value.count = 6
    record.scope.stop()
    await vi.advanceTimersByTimeAsync(1000)
    expect(record.save).toHaveBeenCalledTimes(2)
  })

  it('discards late server responses from the previous account', async () => {
    const record = setup()
    const pending = Promise.withResolvers<{ revision: number, data: string }>()
    record.load.mockReturnValueOnce(pending.promise)
    record.offline.value = false
    const loading = record.sync()
    record.user.value = 'u2'
    pending.resolve({ revision: 1, data: '{"count":10}' })
    await loading
    expect(record.data.value.count).toBe(0)
    expect(record.save).not.toHaveBeenCalled()
    record.scope.stop()
  })
})
