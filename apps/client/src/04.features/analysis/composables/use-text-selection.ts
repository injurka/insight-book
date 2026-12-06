import type { AnalysisSource } from '~/01.shared/store/analysis/analysis.store'
import { getCurrentScope, onScopeDispose, watch } from 'vue'
import { useTts } from '~/01.shared/composables/use-tts'
import { findQuoteTextAtPoint } from '~/01.shared/lib/dom-highlighter'
import { safeDecodeURIComponent } from '~/01.shared/lib/helpers'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'

function isValidWordTarget(
  word: string,
  pos: string | undefined,
  sentenceId: number,
  tokenIndex: number,
): boolean {
  if (!word || !pos || pos === 'x')
    return false

  if (Number.isNaN(sentenceId) || Number.isNaN(tokenIndex))
    return false

  return /[\p{L}\p{N}]/u.test(word)
}

function clearSelectionRanges() {
  const sel = window.getSelection()

  if (sel) {
    if (sel.removeAllRanges)
      sel.removeAllRanges()
    else if ('empty' in sel)
      (sel as unknown as { empty: () => void }).empty()
  }
}

interface TextSelectionOptions {
  suppressClickAfterLongPress?: boolean
  getSource?: () => AnalysisSource | undefined
}

export function useTextSelection({ suppressClickAfterLongPress = false, getSource = () => undefined }: TextSelectionOptions = {}) {
  const analysisStore = useAnalysisStore()
  const { speak, stop, isPlaying, isLoading } = useTts()
  let pressTimer: ReturnType<typeof setTimeout> | null = null
  let selectionChangeListener: (() => void) | null = null
  let pressMoveListener: ((e: Event) => void) | null = null
  let pressScrollListener: (() => void) | null = null
  let pressOriginX = 0
  let pressOriginY = 0
  let didLongPress = false
  let currentPlayingBtn: HTMLElement | null = null

  watch([isPlaying, isLoading], ([playing, loading]) => {
    if (!playing && !loading && currentPlayingBtn) {
      currentPlayingBtn.classList.remove('is-playing')
      currentPlayingBtn = null
    }
  })

  function clearPressTimer() {
    if (pressTimer) {
      clearTimeout(pressTimer)
      pressTimer = null
    }

    if (selectionChangeListener) {
      document.removeEventListener('selectionchange', selectionChangeListener)
      selectionChangeListener = null
    }

    if (pressMoveListener) {
      window.removeEventListener('pointermove', pressMoveListener, { capture: true })
      window.removeEventListener('touchmove', pressMoveListener, { capture: true })
      pressMoveListener = null
    }

    if (pressScrollListener) {
      window.removeEventListener('scroll', pressScrollListener, { capture: true })
      pressScrollListener = null
    }
  }

  function getClientCoords(event: MouseEvent | TouchEvent): { x: number, y: number } {
    if ('touches' in event && event.touches.length > 0) {
      return { x: event.touches[0].clientX, y: event.touches[0].clientY }
    }

    if ('clientX' in event) {
      return { x: event.clientX, y: event.clientY }
    }

    return { x: 0, y: 0 }
  }

  function capturePressOrigin(event: MouseEvent | TouchEvent) {
    const coords = getClientCoords(event)
    pressOriginX = coords.x
    pressOriginY = coords.y

    pressMoveListener = (e: Event) => {
      const moveCoords = getClientCoords(e as MouseEvent | TouchEvent)
      const dx = Math.abs(moveCoords.x - pressOriginX)
      const dy = Math.abs(moveCoords.y - pressOriginY)

      if (dx > 10 || dy > 10)
        clearPressTimer()
    }

    window.addEventListener('pointermove', pressMoveListener, { capture: true, passive: true })
    window.addEventListener('touchmove', pressMoveListener, { capture: true, passive: true })

    pressScrollListener = () => clearPressTimer()
    window.addEventListener('scroll', pressScrollListener, { capture: true, passive: true })
  }

  function shouldIgnorePointerDown(event: MouseEvent | TouchEvent, targetEl: HTMLElement | null): boolean {
    if (suppressClickAfterLongPress && 'button' in event && event.button !== 0)
      return true

    return Boolean(targetEl?.closest?.('.interleaved-translation, .split-translation, .sentence-tts-btn, .grammar-rule-badge, .sentence-action-btn, .sentence-inline-actions, .sentence-translation-box'))
  }

  function extractSentenceText(target: HTMLElement | null, fallbackText?: string): string {
    if (target?.dataset.rawSent)
      return safeDecodeURIComponent(target.dataset.rawSent)

    if (fallbackText)
      return fallbackText.replace(/\n+/g, '')

    return ''
  }

  function onPointerDown(event: MouseEvent | TouchEvent, fallbackText?: string) {
    clearPressTimer()

    didLongPress = false

    const targetEl = event.target as HTMLElement | null

    if (shouldIgnorePointerDown(event, targetEl))
      return

    const target = targetEl?.closest?.('.sentence') as HTMLElement | null
    const coords = getClientCoords(event)
    const quoteText = targetEl ? findQuoteTextAtPoint(targetEl, coords.x, coords.y) : undefined
    const rawSent = quoteText || extractSentenceText(target, fallbackText)

    if (!rawSent || !/[\p{L}\p{N}]/u.test(rawSent))
      return

    capturePressOrigin(event)

    selectionChangeListener = () => {
      const selection = window.getSelection()

      if (selection && selection.toString().trim().length > 0)
        clearPressTimer()
    }

    document.addEventListener('selectionchange', selectionChangeListener)

    pressTimer = setTimeout(() => {
      const selection = window.getSelection()

      if (selection && selection.toString().trim().length > 0)
        return

      let context = ''

      if (target) {
        const prev = target.previousElementSibling?.textContent || ''
        const next = target.nextElementSibling?.textContent || ''
        context = `${prev} [${rawSent}] ${next}`.trim()
      }

      didLongPress = true
      analysisStore.closePopover()
      analysisStore.closeSelectionTooltip()

      if ('vibrate' in navigator) {
        try {
          navigator.vibrate(50)
        }
        catch { }
      }

      analyzeSentence(rawSent, context)
    }, 500)
  }

  function analyzeSentence(sentence: string, context: string) {
    const source = getSource()

    if (source)
      analysisStore.handleSentenceAnalysis(sentence, context, source)
    else
      analysisStore.handleSentenceAnalysis(sentence, context)
  }

  function onPointerUp() {
    clearPressTimer()
  }

  function handleTtsBtnClick(event: MouseEvent, targetEl: HTMLElement): boolean {
    const ttsBtn = targetEl.closest('.sentence-tts-btn') as HTMLElement | null

    if (!ttsBtn)
      return false

    event.stopPropagation()
    event.preventDefault()
    const text = safeDecodeURIComponent(ttsBtn.dataset.ttsText || '')

    if (!text)
      return true

    const prevBtn = currentPlayingBtn

    if (ttsBtn === prevBtn) {
      stop()
      ttsBtn.classList.remove('is-playing')
      currentPlayingBtn = null

      return true
    }

    if (prevBtn)
      prevBtn.classList.remove('is-playing')

    ttsBtn.classList.add('is-playing')
    currentPlayingBtn = ttsBtn

    void speak(text).then((started: boolean) => {
      if (started || currentPlayingBtn !== ttsBtn)
        return

      ttsBtn.classList.remove('is-playing')

      if (prevBtn && prevBtn.isConnected && isPlaying.value) {
        prevBtn.classList.add('is-playing')
        currentPlayingBtn = prevBtn
      }
      else {
        currentPlayingBtn = null
      }
    })

    return true
  }

  function handleTranslationBlurClick(event: MouseEvent, targetEl: HTMLElement): boolean {
    const translationSpan = targetEl.closest('.interleaved-translation, .split-translation') as HTMLElement | null

    if (!translationSpan)
      return false

    if (translationSpan.classList.contains('is-blurred')) {
      translationSpan.classList.remove('is-blurred')
      event.stopPropagation()

      return true
    }

    return false
  }

  function handleGrammarBadgeClick(event: MouseEvent, targetEl: HTMLElement): boolean {
    const grammarBadge = targetEl.closest('.grammar-rule-badge') as HTMLElement | null

    if (!grammarBadge)
      return false

    const translationSpan = grammarBadge.closest('.interleaved-translation, .split-translation')

    if (translationSpan && translationSpan.classList.contains('is-blurred')) {
      event.stopPropagation()

      return true
    }

    event.stopPropagation()
    const pattern = safeDecodeURIComponent(grammarBadge.dataset.pattern || '')
    const explanation = safeDecodeURIComponent(grammarBadge.dataset.explanation || '')
    const example = safeDecodeURIComponent(grammarBadge.dataset.example || '')
    analysisStore.openGrammarPopover(
      pattern,
      explanation,
      example,
      grammarBadge,
    )

    return true
  }

  function suppressLongPressClick(event: MouseEvent): boolean {
    if (!suppressClickAfterLongPress || !didLongPress || event.detail === 0)
      return false

    didLongPress = false
    event.stopPropagation()

    return true
  }

  function onWordClick(event: MouseEvent) {
    clearPressTimer()

    const targetEl = event.target as HTMLElement

    if (
      suppressLongPressClick(event)
      || handleTtsBtnClick(event, targetEl)
      || handleTranslationBlurClick(event, targetEl)
      || handleGrammarBadgeClick(event, targetEl)
    ) {
      return
    }

    const target = targetEl.closest('.word') as HTMLElement | null

    if (!target)
      return

    const pos = target.dataset.pos
    const word = safeDecodeURIComponent(target.dataset.word || '')
    const sentenceId = Number(target.dataset.sentId)
    const tokenIndex = Number(target.dataset.tokenIdx)

    if (!isValidWordTarget(
      word,
      pos,
      sentenceId,
      tokenIndex,
    )) {
      return
    }

    const sentenceEl = target.closest('.sentence') as HTMLElement | null
    const contextSentence = sentenceEl ? safeDecodeURIComponent(sentenceEl.dataset.rawSent || '') : ''

    clearSelectionRanges()
    event.stopPropagation()

    analysisStore.handleWordClick(
      word,
      pos!,
      sentenceId,
      tokenIndex,
      target,
      contextSentence,
      getSource(),
    )
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      clearPressTimer()
      currentPlayingBtn = null
    })
  }

  return {
    onPointerDown,
    onPointerUp,
    onWordClick,
  }
}
