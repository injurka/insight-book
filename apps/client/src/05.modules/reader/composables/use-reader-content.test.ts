// @vitest-environment jsdom
import type { Highlight, LlmAnalysis, PagePayload } from '~/01.shared/types/models'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useAnalysisStore } from '~/03.domain/analysis'
import { useHighlightsStore } from '~/03.domain/highlight'
import { useGlobalSettingsStore } from '~/03.domain/settings'
import { useReaderStore } from '../store/reader.store'
import { patchTranslationsInContainer, useReaderContent } from './use-reader-content'
import { CONTINUOUS_WINDOW_SIZE, trimContinuousWindow } from './use-reader-continuous'

// Mock heavy external dependencies pulled in transitively by the stores:
// repositories (IndexedDB / localforage / fetch), analytics and pinia-colada queries.
vi.mock('~/03.domain/repositories', () => ({
  useRepos: () => new Proxy({}, {
    get: () => new Proxy({}, {
      get: () => vi.fn(async () => null),
    }),
  }),
}))

vi.mock('~/00.infrastructure/telemetry/use-tracking', () => ({
  useTracking: () => ({ trackEvent: vi.fn() }),
}))

vi.mock('~/03.domain/highlight', async () => {
  const { defineStore } = await import('pinia')

  return { useHighlightsStore: defineStore('test-highlights', { state: () => ({ highlights: [] as Highlight[] }) }) }
})

vi.mock('@pinia/colada', () => ({
  useQuery: () => ({
    data: ref(null),
    error: ref(null),
    isLoading: ref(false),
    refetch: vi.fn(async () => { }),
  }),
  useMutation: () => ({ mutateAsync: vi.fn(async (arg: unknown) => arg) }),
  useQueryCache: () => ({ invalidateQueries: vi.fn() }),
}))

function wordSpan(sentId: string, idx: number, text: string): string {
  return `<span class="word" data-sent-id="${sentId}" data-token-idx="${idx}" data-word="${text}">${text}</span>`
}

function sentenceSpan(sentId: string, words: string[]): string {
  const rawSent = encodeURIComponent(words.join(' '))
  const inner = words.map((w, i) => wordSpan(sentId, i, w)).join(' ')

  return `<span class="sentence" data-sent-id="${sentId}" data-raw-sent="${rawSent}">${inner}</span>`
}

function setPage(inner: string, pageNum = 1) {
  const readerStore = useReaderStore()
  // Wrap in a block element like real page content: DOMPurify under happy-dom
  // strips the first top-level inline element.
  const content = `<div class="page">${inner}</div>`
  readerStore.currentPage = {
    bookId: 1,
    pageNum,
    totalPages: 10,
    content,
  } as PagePayload
}

describe('useReaderContent - applyTranslations (left pane)', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelViewMode = 'interleaved'
    settingsStore.showSentenceTtsButton = false
    settingsStore.parallelBlurTranslation = false
    settingsStore.parallelShowGrammar = false
  })

  it('inserts an interleaved-translation span after a translated sentence', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'привет мир' } as LlmAnalysis, timestamp: 1 },
    ]

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).toContain('class="interleaved-translation ')
    expect(html).toContain('<span class="translation-text">привет мир</span>')
    // translation must be placed after the sentence, not inside it
    expect(html.indexOf('</span><span class="interleaved-translation')).toBeGreaterThan(-1)
  })

  it('reserves an unblurred translation block when no translation exists', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).toContain('interleaved-translation translation-pending')
    expect(html).not.toContain('is-blurred')
    expect(html).not.toContain('exact-highlight')
    expect(html).not.toContain('sentence-tts-btn')
  })

  it('escapes HTML in the translation text', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: '<img src=x onerror=alert(1)>' } as LlmAnalysis, timestamp: 1 },
    ]

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('does not bake highlights into the HTML (they are applied via CSS Custom Highlight API)', () => {
    setPage(sentenceSpan('s1', ['hello', 'brave', 'world']))
    const highlightsStore = useHighlightsStore()
    highlightsStore.highlights.push({
      id: 1,
      bookId: 1,
      text: 'brave',
      color: '#fde047',
      pageNum: 1,
    } as Highlight)

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).not.toContain('exact-highlight')
    expect(html).toMatch(/class="word"[^>]*>brave<\/span>/)
  })

  it('produces identical output on repeated reads (no duplicated insertions)', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'привет мир' } as LlmAnalysis, timestamp: 1 },
    ]

    const { leftPaneContent } = useReaderContent()
    const first = leftPaneContent.value
    const second = leftPaneContent.value

    expect(first).toBe(second)
    expect((second.match(/interleaved-translation/g) || []).length).toBe(1)
  })

  it('inserts translation only once for duplicate data-sent-id in one pass', () => {
    const content = sentenceSpan('s1', ['hello', 'world']) + sentenceSpan('s1', ['hello', 'world'])
    setPage(content)
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'привет мир' } as LlmAnalysis, timestamp: 1 },
    ]

    const { leftPaneContent } = useReaderContent()
    expect((leftPaneContent.value.match(/interleaved-translation/g) || []).length).toBe(1)
  })

  it.each([
    ['EPUB span', '<span class="class_s4sc">', '</span>', 'The transformation occurred', ' at approximately 2:23 AM, Pacific Standard Time. '],
    ['nested emphasis', '<strong><em>', '</em></strong>', 'The transformation occurred', ' at approximately 2:23 AM, Pacific Standard Time. '],
    ['split word', '<em>', '</em>', 'The ca', 't sleeps. '],
  ])('places one TTS button and translation at the end across %s', (
    _,
    open,
    close,
    first,
    last,
  ) => {
    const raw = first + last
    const fragment = (text: string) => `<span class="sentence" data-sent-id="0" data-raw-sent="${encodeURIComponent(raw)}">${text}</span>`
    setPage(`<p>${open}${fragment(first)}${close}${fragment(last)}${sentenceSpan('1', ['Next.'])}</p>`)
    useGlobalSettingsStore().showSentenceTtsButton = true
    useAnalysisStore().analysisHistory = [{ sentence: raw, analysis: { translation: 'Перевод' } as LlmAnalysis, timestamp: 1 }]
    const doc = new DOMParser().parseFromString(useReaderContent().leftPaneContent.value, 'text/html')
    const fragments = doc.querySelectorAll('.sentence[data-sent-id="0"]')
    expect(fragments).toHaveLength(2)
    expect(fragments[0].querySelector('.sentence-tts-btn')).toBeNull()
    expect(fragments[0].textContent).toBe(first)
    expect(doc.querySelectorAll('.interleaved-translation:not(.translation-pending)')).toHaveLength(1)
    expect(fragments[1].querySelectorAll('.sentence-tts-btn')).toHaveLength(1)
    expect(fragments[1].querySelector('.sentence-tts-btn')?.getAttribute('data-tts-text')).toBe(encodeURIComponent(raw))
    expect(fragments[1].nextElementSibling?.classList.contains('interleaved-translation')).toBe(true)
    expect(fragments[1].nextElementSibling?.nextElementSibling?.getAttribute('data-sent-id')).toBe('1')
    expect(doc.querySelectorAll('.sentence-tts-btn')).toHaveLength(2)
    expect(doc.querySelector('.class_s4sc, strong, em')?.textContent).toBe(first)
  })

  it('keeps repeated text with distinct sentence IDs separate', () => {
    useGlobalSettingsStore().showSentenceTtsButton = true
    setPage(sentenceSpan('0', ['Hello.']) + sentenceSpan('1', ['Hello.']))
    useAnalysisStore().analysisHistory = [{ sentence: 'Hello.', analysis: { translation: 'Перевод' } as LlmAnalysis, timestamp: 1 }]
    const doc = new DOMParser().parseFromString(useReaderContent().leftPaneContent.value, 'text/html')
    expect(doc.querySelectorAll('.sentence-tts-btn')).toHaveLength(2)
    expect(doc.querySelectorAll('.interleaved-translation')).toHaveLength(2)
  })

  it('adds is-blurred class and grammar badges when settings are enabled', () => {
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelBlurTranslation = true
    settingsStore.parallelShowGrammar = true
    setPage(sentenceSpan('s1', ['hello', 'world']))
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      {
        sentence: 'hello world',
        analysis: {
          translation: 'привет мир',
          grammarRules: [{ pattern: 'hello + noun', explanation: 'greeting', example: 'hello world' }],
        } as LlmAnalysis,
        timestamp: 1,
      },
    ]

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).toContain('interleaved-translation is-blurred')
    expect(html).toContain('class="grammar-rules-container"')
    expect(html).toContain('class="grammar-rule-badge"')
  })

  it('inserts a sentence TTS button when the setting is enabled', () => {
    const settingsStore = useGlobalSettingsStore()
    settingsStore.showSentenceTtsButton = true
    setPage(sentenceSpan('s1', ['hello', 'world']))

    const { leftPaneContent } = useReaderContent()
    const html = leftPaneContent.value

    expect(html).toContain('class="sentence-tts-btn"')
    expect(html).toContain(`data-tts-text="${encodeURIComponent('hello world')}"`)
  })
})

describe('useReaderContent - applyTranslations (right pane, split mode)', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelViewMode = 'split'
    settingsStore.parallelBlurTranslation = false
    settingsStore.parallelShowGrammar = false
  })

  it('replaces translated sentence content with split-translation and has-translation class', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'привет мир' } as LlmAnalysis, timestamp: 1 },
    ]

    const { translatedPageContent } = useReaderContent()
    const html = translatedPageContent.value

    expect(html).toContain('class="sentence has-translation"')
    expect(html).toContain('class="split-translation ')
    expect(html).toContain('<span class="translation-text">привет мир</span>')
  })

  it('shows a placeholder instead of duplicating untranslated source text', () => {
    setPage(sentenceSpan('s1', ['hello', 'world']))

    const { translatedPageContent } = useReaderContent()
    const html = translatedPageContent.value

    expect(html).toContain('class="split-translation translation-pending"')
    expect(new DOMParser().parseFromString(html, 'text/html').body.textContent).not.toContain('hello')
  })

  it('hides a sentence whose data-sent-id was already translated in the same pass', () => {
    const content = sentenceSpan('s1', ['hello', 'world']) + sentenceSpan('s1', ['hello', 'world'])
    setPage(content)
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'привет мир' } as LlmAnalysis, timestamp: 1 },
    ]

    const { translatedPageContent } = useReaderContent()
    const html = translatedPageContent.value

    expect((html.match(/split-translation/g) || []).length).toBe(1)
    expect(html).toContain('style="display: none;"')
  })

  it('groups inline fragments into one aligned row without losing source formatting', () => {
    const raw = encodeURIComponent('Hello world.')
    setPage(`<p><strong><span class="sentence" data-sent-id="s1" data-raw-sent="${raw}">Hello </span></strong><span class="sentence" data-sent-id="s1" data-raw-sent="${raw}">world.</span>${sentenceSpan('s2', ['Next.'])}</p>`)
    const { leftPaneContent, translatedPageContent } = useReaderContent()
    const left = new DOMParser().parseFromString(leftPaneContent.value, 'text/html')
    const right = new DOMParser().parseFromString(translatedPageContent.value, 'text/html')
    expect(left.querySelectorAll('.parallel-sentence')).toHaveLength(2)
    expect(right.querySelectorAll('.parallel-sentence')).toHaveLength(2)
    expect(left.querySelector('.parallel-sentence')?.textContent).toBe('Hello world.')
    expect(left.querySelector('.parallel-sentence strong')?.textContent).toBe('Hello ')
    expect(right.querySelectorAll('.translation-pending')).toHaveLength(2)
  })

  it('does not count an empty analysis as a ready translation and tracks only tasks on this page', () => {
    setPage(sentenceSpan('s1', ['hello']))
    const analysis = useAnalysisStore()
    analysis.analysisHistory = [{ sentence: 'hello', analysis: { translation: ' ' } as LlmAnalysis, timestamp: 1 }]
    const { pageTranslationProgress, isPageTranslating } = useReaderContent()
    expect(pageTranslationProgress.value.translated).toBe(0)
    analysis.taskQueue = [{
      id: 'other',
      type: 'sentence',
      text: 'other page',
      priority: 1,
      status: 'processing',
    }]
    expect(isPageTranslating.value).toBe(false)
    analysis.taskQueue.push({
      id: 'current',
      type: 'sentence',
      text: 'hello',
      priority: 1,
      status: 'processing',
    })
    expect(isPageTranslating.value).toBe(true)
    analysis.taskQueue[1].status = 'error'
    expect(isPageTranslating.value).toBe(false)

    const reader = useReaderStore()
    reader.pendingAutoTranslatePageNum = 1
    expect(isPageTranslating.value).toBe(true)
    reader.pendingAutoTranslatePageNum = 2
    expect(isPageTranslating.value).toBe(false)
  })

  it('returns empty content when not in parallel (split) view', () => {
    const settingsStore = useGlobalSettingsStore()
    settingsStore.parallelViewMode = 'interleaved'
    setPage(sentenceSpan('s1', ['hello', 'world']))

    const { translatedPageContent } = useReaderContent()
    expect(translatedPageContent.value).toBe('')
  })
})

describe('useReaderContent - pageTranslationProgress', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('computes progress from translated sentences on the page', () => {
    const content = sentenceSpan('s1', ['hello', 'world']) + sentenceSpan('s2', ['goodbye', 'world'])
    setPage(content)
    const analysisStore = useAnalysisStore()
    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'x' } as LlmAnalysis, timestamp: 1 },
    ]

    const { pageTranslationProgress } = useReaderContent()
    const progress = pageTranslationProgress.value

    expect(progress.total).toBe(2)
    expect(progress.translated).toBe(1)
    expect(progress.percentage).toBe(50)
    expect(progress.isFullyTranslated).toBe(false)
  })

  it('counts a sentence split across inline formatting once', () => {
    const raw = encodeURIComponent('The cat sleeps.')
    setPage(`<p><span class="sentence" data-sent-id="0" data-raw-sent="${raw}">The ca</span><em><span class="sentence" data-sent-id="0" data-raw-sent="${raw}">t</span></em><span class="sentence" data-sent-id="0" data-raw-sent="${raw}"> sleeps.</span></p>${sentenceSpan('1', ['Next'])}`)
    useAnalysisStore().analysisHistory = [{ sentence: 'The cat sleeps.', analysis: { translation: 'x' } as LlmAnalysis, timestamp: 1 }]
    expect(useReaderContent().pageTranslationProgress.value).toEqual({ total: 2, translated: 1, percentage: 50, isFullyTranslated: false })
  })

  it('counts repeated text with distinct sentence IDs separately', () => {
    setPage(sentenceSpan('0', ['hello']) + sentenceSpan('1', ['hello']))
    useAnalysisStore().analysisHistory = [{ sentence: 'hello', analysis: { translation: 'x' } as LlmAnalysis, timestamp: 1 }]
    expect(useReaderContent().pageTranslationProgress.value).toMatchObject({ total: 2, translated: 2, percentage: 100 })
  })

  it('treats a page without sentences as fully translated', () => {
    setPage('<p>no sentences here</p>')

    const { pageTranslationProgress } = useReaderContent()
    expect(pageTranslationProgress.value).toEqual({
      total: 0,
      translated: 0,
      percentage: 100,
      isFullyTranslated: true,
    })
  })
})

describe('useReaderContent - in-place DOM translation patching', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('keeps leftPaneBaseHtml stable when analysisHistory updates', () => {
    useGlobalSettingsStore().parallelViewMode = 'interleaved'
    setPage(sentenceSpan('s1', ['hello', 'world']) + sentenceSpan('s2', ['next']))

    const analysisStore = useAnalysisStore()
    const { leftPaneBaseHtml } = useReaderContent()
    const before = leftPaneBaseHtml.value

    analysisStore.analysisHistory = [
      { sentence: 'hello world', analysis: { translation: 'Привет, мир' } as LlmAnalysis, timestamp: 1 },
    ]

    expect(leftPaneBaseHtml.value).toBe(before)
  })

  it('patches translation slots in-place without recreating surrounding word nodes', () => {
    useGlobalSettingsStore().parallelViewMode = 'interleaved'
    setPage(sentenceSpan('s1', ['hello', 'world']) + sentenceSpan('s2', ['next']))

    const { leftPaneBaseHtml } = useReaderContent()
    const container = document.createElement('div')
    container.innerHTML = leftPaneBaseHtml.value

    const firstWordEl = container.querySelector('.word')
    expect(firstWordEl).not.toBeNull()

    const firstMap: Record<string, LlmAnalysis> = {
      'hello world': { translation: 'Привет, мир', grammarRules: [], transcription: '', vocabulary: [] },
    }
    const patchedFirst = patchTranslationsInContainer(container, firstMap, {
      blur: false,
      showGrammar: false,
    })

    expect(patchedFirst).toBe(1)
    expect(container.querySelector('.word')).toBe(firstWordEl)
    expect(container.querySelector('.interleaved-translation .translation-text')?.textContent).toBe('Привет, мир')

    // Re-patching with identical map is a no-op
    const patchedSecond = patchTranslationsInContainer(container, firstMap, {
      blur: false,
      showGrammar: false,
    })
    expect(patchedSecond).toBe(0)

    // Adding second translation patches ONLY the second slot and keeps word DOM identity intact
    const secondMap: Record<string, LlmAnalysis> = {
      'hello world': { translation: 'Привет, мир', grammarRules: [], transcription: '', vocabulary: [] },
      'next': { translation: 'Дальше', grammarRules: [], transcription: '', vocabulary: [] },
    }
    const patchedThird = patchTranslationsInContainer(container, secondMap, {
      blur: false,
      showGrammar: false,
    })

    expect(patchedThird).toBe(1)
    expect(container.querySelector('.word')).toBe(firstWordEl)
    const rendered = [...container.querySelectorAll('.interleaved-translation .translation-text')].map(el => el.textContent)
    expect(rendered).toEqual(['Привет, мир', 'Дальше'])
  })
})

describe('trimContinuousWindow', () => {
  function makePages(nums: number[]): PagePayload[] {
    return nums.map(pageNum => ({
      bookId: 1,
      pageNum,
      totalPages: 50,
      content: `<p>Page ${pageNum}</p>`,
    }))
  }

  it('keeps pages untouched when count is within CONTINUOUS_WINDOW_SIZE', () => {
    const pages = makePages([1, 2, 3, 4, 5, 6, 7])
    const result = trimContinuousWindow(pages, 4, 'append')

    expect(CONTINUOUS_WINDOW_SIZE).toBe(7)
    expect(result.pages).toHaveLength(7)
    expect(result.trimmedTopPages).toEqual([])
    expect(result.trimmedBottomPages).toEqual([])
  })

  it('trims oldest top pages when appending beyond maxWindow', () => {
    const pages = makePages([1, 2, 3, 4, 5, 6, 7, 8, 9])
    const result = trimContinuousWindow(pages, 7, 'append')

    expect(result.pages.map(p => p.pageNum)).toEqual([3, 4, 5, 6, 7, 8, 9])
    expect(result.trimmedTopPages).toEqual([1, 2])
    expect(result.trimmedBottomPages).toEqual([])
  })

  it('trims furthest bottom pages when prepending beyond maxWindow', () => {
    const pages = makePages([2, 3, 4, 5, 6, 7, 8, 9])
    const result = trimContinuousWindow(pages, 4, 'prepend')

    expect(result.pages.map(p => p.pageNum)).toEqual([2, 3, 4, 5, 6, 7, 8])
    expect(result.trimmedTopPages).toEqual([])
    expect(result.trimmedBottomPages).toEqual([9])
  })
})
