import type { LearningApi } from '@injurka/insight-book-plugin-api'
import { useLearningRecord } from '@injurka/insight-book-plugin-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createLearningHub } from './learning'

const dictionary = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn() }))
const getPage = vi.hoisted(() => vi.fn())
vi.mock('~/03.domain/repositories', () => ({ useRepos: () => ({ dictionary, book: { getPage }, learning: {} }) }))
vi.mock('~/03.domain/settings', () => ({ useGlobalSettingsStore: () => ({ appLanguage: 'ru' }) }))
vi.mock('~/03.domain/learning', () => ({ learningRepository: {}, learningScope: () => 'u1' }))
vi.mock('~/03.domain/network', () => ({ useNetworkStore: () => ({ effectiveOffline: false }) }))

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

describe('learning integrations', () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [] })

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

  const book = {
    id: 8,
    language: 'en',
    title: 'Book',
    totalPages: 4,
    currentPage: 1,
  }

  it('uses the original sentence for inflected words without recording a page read', async () => {
    const source = createLearningHub().forPlugin('reading-insights', router)
    const signal = new AbortController().signal
    getPage.mockResolvedValueOnce({ content: '<span data-raw-sent="She%20went%20home."><span class="word" data-word="went">went</span></span>' })
    expect(await source.wordContext(
      book,
      2,
      ['go', 'went'],
      signal,
    )).toBe('She went home.')
    expect(getPage).toHaveBeenCalledWith(
      8,
      2,
      true,
      { signal },
    )
  })

  it('preserves existing cards and only inserts on a confirmed dictionary miss', async () => {
    const source = createLearningHub().forPlugin('reading-insights', router)
    dictionary.get.mockResolvedValueOnce({ translation: 'идти' })
    expect(await source.addStudyWord(book, 'go', 'ехать')).toBe('идти')
    dictionary.get.mockRejectedValueOnce(new Error('offline'))
    await expect(source.addStudyWord(book, 'go', 'ехать')).rejects.toThrow('offline')
    expect(dictionary.upsert).not.toHaveBeenCalled()
    dictionary.get.mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404 }))
    await source.addStudyWord(
      book,
      'go',
      'идти',
      'She went home.',
    )
    expect(dictionary.upsert).toHaveBeenCalledWith({
      word: 'go',
      translation: 'идти',
      language: 'en',
      contextSentence: 'She went home.',
      contextBookId: 8,
    })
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
