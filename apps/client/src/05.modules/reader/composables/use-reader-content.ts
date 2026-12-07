import type { Ref } from 'vue'
import type { LlmAnalysis, PagePayload } from '~/01.shared/types/models'
import { computed } from 'vue'
import { getMediaUrl, safeDecodeURIComponent } from '~/01.shared/lib/helpers'
import { sanitizeHtml } from '~/01.shared/lib/sanitize-html'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useReaderStore } from '../store/reader.store'

const TTS_BTN_SVG = '<svg class="icon-play" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="M14,3.23V5.29C16.89,6.15 19,8.83 19,12C19,15.17 16.89,17.85 14,18.71V20.77C18.03,19.86 21,16.28 21,12C21,7.72 18.03,4.14 14,3.23M16.5,12C16.5,10.23 15.5,8.71 14,7.97V16C15.5,15.29 16.5,13.77 16.5,12M3,9V15H7L12,20V4L7,9H3Z"/></svg><svg class="icon-playing" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor"><path d="M18,18H6V6H18V18Z"/></svg>'

interface GrammarRuleLike {
  pattern?: string
  explanation?: string
  example?: string
}

interface ParsedPageMeta {
  sentences: Map<string, string>
  sentenceTexts: Set<string>
}

export interface PatchTranslationOptions {
  blur: boolean
  showGrammar: boolean
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function sentenceKey(span: Element, index: number): string {
  return span.getAttribute('data-sent-id') || `fragment-${index}`
}

function buildPendingNodes(doc: Document, rawSent: string): Node[] {
  const words = rawSent.match(/\S+/gu) || []
  const nodes: Node[] = []

  words.forEach((word, index) => {
    if (index > 0)
      nodes.push(doc.createTextNode(' '))

    const span = doc.createElement('span')
    span.className = 'translation-pending-word'
    span.setAttribute('aria-hidden', 'true')
    span.setAttribute('data-placeholder-word', word)
    nodes.push(span)
  })

  return nodes
}

function buildGrammarContainer(doc: Document, rules: GrammarRuleLike[] | undefined, showGrammar: boolean): HTMLElement | null {
  if (!showGrammar || !rules || rules.length === 0)
    return null

  const container = doc.createElement('span')
  container.className = 'grammar-rules-container'

  for (const rule of rules) {
    const badge = doc.createElement('span')
    badge.className = 'grammar-rule-badge'
    badge.setAttribute('data-pattern', encodeURIComponent(rule.pattern || ''))
    badge.setAttribute('data-explanation', encodeURIComponent(rule.explanation || ''))
    badge.setAttribute('data-example', encodeURIComponent(rule.example || ''))
    badge.textContent = rule.pattern || ''
    container.appendChild(badge)
  }

  return container
}

function buildTranslationSignature(analysis: LlmAnalysis | undefined, options: PatchTranslationOptions): string {
  const text = analysis?.translation?.trim() || ''

  if (!text)
    return 'pending'

  const grammarSig = options.showGrammar && analysis?.grammarRules?.length
    ? analysis.grammarRules.map(r => `${r.pattern || ''}\u0001${r.explanation || ''}\u0001${r.example || ''}`).join('\u0002')
    : ''

  return `ready|${options.blur ? '1' : '0'}|${text}|${grammarSig}`
}

function renderPendingSlot(
  slot: HTMLElement,
  rawSent: string,
  baseClass: string,
  parentSentence: HTMLElement | null,
): void {
  slot.className = `${baseClass} translation-pending`
  slot.replaceChildren(...buildPendingNodes(slot.ownerDocument, rawSent))
  parentSentence?.classList.remove('has-translation')
}

function renderTranslatedSlot(
  slot: HTMLElement,
  baseClass: string,
  analysis: LlmAnalysis,
  options: PatchTranslationOptions,
  parentSentence: HTMLElement | null,
): void {
  const doc = slot.ownerDocument
  const blurClass = options.blur ? 'is-blurred' : ''
  slot.className = `${baseClass} ${blurClass}`

  const textNode = doc.createElement('span')
  textNode.className = 'translation-text'
  textNode.textContent = analysis.translation

  const grammarContainer = buildGrammarContainer(doc, analysis.grammarRules, options.showGrammar)
  const children: Node[] = grammarContainer ? [textNode, grammarContainer] : [textNode]
  slot.replaceChildren(...children)
  parentSentence?.classList.add('has-translation')
}

function updateSlotElement(
  slot: HTMLElement,
  rawSent: string,
  kind: 'interleaved' | 'split',
  analysis: LlmAnalysis | undefined,
  options: PatchTranslationOptions,
): boolean {
  const signature = buildTranslationSignature(analysis, options)

  if (slot.dataset.translationSig === signature)
    return false

  slot.dataset.translationSig = signature
  const baseClass = kind === 'interleaved' ? 'interleaved-translation' : 'split-translation'
  const parentSentence = kind === 'split' ? slot.parentElement : null

  if (!analysis || !analysis.translation?.trim()) {
    renderPendingSlot(
      slot,
      rawSent,
      baseClass,
      parentSentence,
    )
  }
  else {
    renderTranslatedSlot(
      slot,
      baseClass,
      analysis,
      options,
      parentSentence,
    )
  }

  return true
}

/**
 * Patches ONLY changed translation slots in-place inside an already-rendered
 * reader DOM container without tearing down surrounding sentence/word nodes.
 */
export function patchTranslationsInContainer(container: ParentNode | null | undefined, translationMap: Record<string, LlmAnalysis>, options: PatchTranslationOptions): number {
  if (!container)
    return 0

  let patchedCount = 0
  const slots = container.querySelectorAll<HTMLElement>('[data-translation-slot]')

  slots.forEach((slot) => {
    const kind = slot.getAttribute('data-translation-slot')

    if (kind !== 'interleaved' && kind !== 'split')
      return

    const rawSent = safeDecodeURIComponent(slot.getAttribute('data-slot-sent') || '')
    const analysis = rawSent ? translationMap[rawSent] : undefined

    if (updateSlotElement(
      slot,
      rawSent,
      kind,
      analysis,
      options,
    )) {
      patchedCount++
    }
  })

  return patchedCount
}

function wrapParallelSentences(doc: Document): void {
  const groups = new Map<string, Element[]>()
  doc.querySelectorAll('.sentence').forEach((span, index) => {
    const key = sentenceKey(span, index)
    const fragments = groups.get(key) || []
    fragments.push(span)
    groups.set(key, fragments)
  })

  for (const [key, fragments] of groups) {
    const range = doc.createRange()
    range.setStartBefore(fragments[0])
    range.setEndAfter(fragments[fragments.length - 1])
    const row = doc.createElement('span')
    row.className = 'parallel-sentence'
    row.setAttribute('data-parallel-id', key)
    row.append(range.extractContents())
    range.insertNode(row)
  }
}

function createSlotElement(doc: Document, kind: 'interleaved' | 'split', rawSent: string): HTMLSpanElement {
  const slot = doc.createElement('span')
  slot.className = `${kind === 'interleaved' ? 'interleaved-translation' : 'split-translation'} translation-pending`
  slot.setAttribute('data-translation-slot', kind)
  slot.setAttribute('data-slot-sent', encodeURIComponent(rawSent))
  slot.dataset.translationSig = 'pending'
  slot.replaceChildren(...buildPendingNodes(doc, rawSent))

  return slot
}

function decorateLeftSkeleton(
  doc: Document,
  showTts: boolean,
  isInterleaved: boolean,
  isParallelView: boolean,
): void {
  const spans = [...doc.querySelectorAll('.sentence')]
  const lastFragments = new Map<string, Element>()
  spans.forEach((span, index) => lastFragments.set(sentenceKey(span, index), span))

  spans.forEach((span, index) => {
    const sentId = sentenceKey(span, index)

    if (lastFragments.get(sentId) !== span)
      return

    const rawSent = safeDecodeURIComponent(span.getAttribute('data-raw-sent') || '')

    if (showTts && rawSent) {
      const ttsBtnHtml = `<button class="sentence-tts-btn" data-tts-text="${encodeURIComponent(rawSent)}" type="button">${TTS_BTN_SVG}</button>`
      span.insertAdjacentHTML('beforeend', ttsBtnHtml)
    }

    if (isInterleaved && rawSent)
      span.insertAdjacentElement('afterend', createSlotElement(doc, 'interleaved', rawSent))
  })

  if (isParallelView)
    wrapParallelSentences(doc)
}

function decorateRightSkeleton(doc: Document): void {
  const seenSentIds = new Set<string>()
  const spans = [...doc.querySelectorAll('.sentence')]

  spans.forEach((span, index) => {
    const sentId = sentenceKey(span, index)

    if (seenSentIds.has(sentId)) {
      span.innerHTML = ''
      ;(span as HTMLElement).style.display = 'none'

      return
    }

    seenSentIds.add(sentId)
    const rawSent = safeDecodeURIComponent(span.getAttribute('data-raw-sent') || '')
    span.replaceChildren(createSlotElement(doc, 'split', rawSent))
  })

  wrapParallelSentences(doc)
}

function buildPatchedHtmlFromBase(baseHtml: string, translationMap: Record<string, LlmAnalysis>, options: PatchTranslationOptions): string {
  if (!baseHtml)
    return ''

  const doc = new DOMParser().parseFromString(baseHtml, 'text/html')
  patchTranslationsInContainer(doc.body, translationMap, options)

  return doc.body.innerHTML
}

export function useReaderContent(pageSource?: Ref<PagePayload | null | undefined> | (() => PagePayload | null | undefined)) {
  const readerStore = useReaderStore()
  const analysisStore = useAnalysisStore()
  const settingsStore = useGlobalSettingsStore()

  const currentPage = computed<PagePayload | null>(() => {
    if (pageSource)
      return (typeof pageSource === 'function' ? pageSource() : pageSource.value) || null

    return readerStore.currentPage
  })

  const translationMap = computed(() => {
    const map: Record<string, LlmAnalysis> = {}

    for (const item of analysisStore.analysisHistory)
      map[item.sentence] = item.analysis

    return map
  })

  const safePageContent = computed(() => {
    if (!currentPage.value?.content)
      return ''

    const sanitized = sanitizeHtml(currentPage.value.content, 'reader')

    if (!sanitized.includes('/api/books/'))
      return sanitized

    return sanitized.replace(/(src=["'])(\/api\/books\/[^"']+)(["'])/g, (
      _,
      prefix: string,
      url: string,
      suffix: string,
    ) => `${prefix}${getMediaUrl(url)}${suffix}`)
  })

  // Parse the page HTML ONCE per page change to extract all sentence metadata
  // without re-running DOMParser on every translation/task tick.
  const parsedPageMeta = computed<ParsedPageMeta>(() => {
    const sentences = new Map<string, string>()
    const sentenceTexts = new Set<string>()

    if (!safePageContent.value)
      return { sentences, sentenceTexts }

    const doc = new DOMParser().parseFromString(safePageContent.value, 'text/html')
    doc.querySelectorAll('.sentence[data-raw-sent]').forEach((span, index) => {
      const rawSent = safeDecodeURIComponent(span.getAttribute('data-raw-sent') || '')

      if (rawSent) {
        sentences.set(sentenceKey(span, index), rawSent)
        sentenceTexts.add(rawSent)
      }
    })

    return { sentences, sentenceTexts }
  })

  // Base skeleton HTML depends ONLY on page content and structural layout flags,
  // never on translationMap — keeping the DOM intact during live auto-translation.
  const leftPaneBaseHtml = computed(() => {
    if (!safePageContent.value)
      return ''

    const doc = new DOMParser().parseFromString(safePageContent.value, 'text/html')
    decorateLeftSkeleton(
      doc,
      settingsStore.showSentenceTtsButton,
      settingsStore.parallelViewMode === 'interleaved',
      readerStore.isParallelView,
    )

    return doc.body.innerHTML
  })

  const rightPaneBaseHtml = computed(() => {
    if (!safePageContent.value || !readerStore.isParallelView)
      return ''

    const doc = new DOMParser().parseFromString(safePageContent.value, 'text/html')
    decorateRightSkeleton(doc)

    return doc.body.innerHTML
  })

  function patchPaneTranslations(container: ParentNode | null | undefined): number {
    return patchTranslationsInContainer(container, translationMap.value, {
      blur: settingsStore.parallelBlurTranslation,
      showGrammar: settingsStore.parallelShowGrammar,
    })
  }

  // Lazy string projections retained for unit tests and non-DOM consumers.
  // ReaderPageBlock uses leftPaneBaseHtml/rightPaneBaseHtml + patchPaneTranslations directly.
  const leftPaneContent = computed(() => buildPatchedHtmlFromBase(leftPaneBaseHtml.value, translationMap.value, {
    blur: settingsStore.parallelBlurTranslation,
    showGrammar: settingsStore.parallelShowGrammar,
  }))

  const translatedPageContent = computed(() => buildPatchedHtmlFromBase(rightPaneBaseHtml.value, translationMap.value, {
    blur: settingsStore.parallelBlurTranslation,
    showGrammar: settingsStore.parallelShowGrammar,
  }))

  const parallelTranslations = computed(() => {
    if (settingsStore.parallelViewMode === 'none' || !currentPage.value?.ocrBlocks)
      return []

    const map = translationMap.value
    const patchOpts: PatchTranslationOptions = {
      blur: settingsStore.parallelBlurTranslation,
      showGrammar: settingsStore.parallelShowGrammar,
    }
    const parser = new DOMParser()

    return currentPage.value.ocrBlocks.map((box) => {
      let resultHtml = ''

      if (box.html) {
        const doc = parser.parseFromString(sanitizeHtml(box.html, 'manga'), 'text/html')
        decorateRightSkeleton(doc)
        patchTranslationsInContainer(doc.body, map, patchOpts)
        resultHtml = doc.body.innerHTML
      }
      else {
        resultHtml = `<span class="untranslated-text">${escapeHtml(box.text.replace(/\n+/g, ''))}</span>`
      }

      return {
        id: box.id,
        text: box.text,
        html: resultHtml,
      }
    })
  })

  const pageTranslationProgress = computed(() => {
    const sentences = parsedPageMeta.value.sentences
    const total = sentences.size

    if (!safePageContent.value)
      return { total: 0, translated: 0, percentage: 0, isFullyTranslated: false }

    if (total === 0)
      return { total: 0, translated: 0, percentage: 100, isFullyTranslated: true }

    const map = translationMap.value
    let translated = 0

    for (const sentence of sentences.values()) {
      if (map[sentence]?.translation?.trim())
        translated++
    }

    return {
      total,
      translated,
      percentage: Math.round((translated / total) * 100),
      isFullyTranslated: translated === total,
    }
  })

  const isPageTranslating = computed(() => {
    const sentenceTexts = parsedPageMeta.value.sentenceTexts

    if (sentenceTexts.size === 0)
      return false

    if (currentPage.value && readerStore.pendingAutoTranslatePageNum === currentPage.value.pageNum)
      return true

    return analysisStore.taskQueue.some(task => task.type === 'sentence'
      && sentenceTexts.has(task.text) && task.status !== 'done' && task.status !== 'error')
  })

  return {
    isPageTranslating,
    leftPaneBaseHtml,
    rightPaneBaseHtml,
    leftPaneContent,
    translatedPageContent,
    parallelTranslations,
    pageTranslationProgress,
    translationMap,
    patchPaneTranslations,
  }
}
