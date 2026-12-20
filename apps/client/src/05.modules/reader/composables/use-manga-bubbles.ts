import type { Highlight, OcrBlock } from '~/01.shared/types/models'
import { computed, ref } from 'vue'
import { hexToRgba, normalizeString } from '~/01.shared/lib/helpers'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { useHighlightsStore } from '../store/highlights.store'
import { useReaderStore } from '../store/reader.store'

function mangaAnchor(box: OcrBlock) {
  return [box.id, box.x, box.y, box.w, box.h].map(Math.round).join(':')
}

export function useMangaBubbles(onPointerDown: (e: MouseEvent | TouchEvent, t: string) => void, onWordClick: (e: MouseEvent) => void) {
  const settingsStore = useGlobalSettingsStore()
  const analysisStore = useAnalysisStore()
  const readerStore = useReaderStore()
  const highlightsStore = useHighlightsStore()

  const activeBubble = ref<OcrBlock | null>(null)
  const bubbleReference = ref<HTMLElement | null>(null)

  function handleBubbleClick(
    event: MouseEvent,
    box: OcrBlock,
    dragDist: number,
    scale: number,
  ) {
    if (dragDist > 10 && scale > 1)
      return

    if (analysisStore.wordPopover)
      analysisStore.closePopover()

    if (settingsStore.mangaOcrDisplayMode === 'popover' || (event.detail === 0 && event.currentTarget instanceof HTMLButtonElement) || !box.w || !box.h) {
      event.stopPropagation()
      activeBubble.value = box
      bubbleReference.value = event.currentTarget as HTMLElement
    }
  }

  function handleBubblePointerDown(event: MouseEvent | TouchEvent, box: OcrBlock) {
    if (settingsStore.mangaOcrDisplayMode === 'hover')
      onPointerDown(event, box.text)
  }

  function closeBubblePopover(event?: Event) {
    const target = event?.target as HTMLElement | null

    if (target?.closest && (target.closest('.word-popover') || target.closest('.kit-dialog') || target.closest('.selection-tooltip')))
      return

    activeBubble.value = null
    bubbleReference.value = null
  }

  function handleBubblePopoverClick(event: MouseEvent) {
    const target = (event.target as HTMLElement).closest('.word') as HTMLElement | null
    const pos = target?.dataset.pos

    if (!target || pos === 'x')
      analysisStore.closePopover()

    else
      onWordClick(event)
  }

  function getBoxStyle(box: OcrBlock) {
    if (!readerStore.currentPage?.imageWidth || !readerStore.currentPage?.imageHeight)
      return {}

    const imgWidth = readerStore.currentPage.imageWidth || 1
    const imgHeight = readerStore.currentPage.imageHeight || 1

    return {
      left: `${(box.x / imgWidth) * 100}%`,
      top: `${(box.y / imgHeight) * 100}%`,
      width: `${(box.w / imgWidth) * 100}%`,
      height: `${(box.h / imgHeight) * 100}%`,
    }
  }

  function getOuterNumberStyle(box: OcrBlock) {
    if (!readerStore.currentPage?.imageWidth || !readerStore.currentPage?.imageHeight)
      return {}

    const imgWidth = readerStore.currentPage.imageWidth || 1
    const imgHeight = readerStore.currentPage.imageHeight || 1

    return {
      left: `calc(${(box.x / imgWidth) * 100}% - 8px)`,
      top: `calc(${(box.y / imgHeight) * 100}% - 8px)`,
    }
  }

  function repeatedTexts(blocks: OcrBlock[]) {
    const repeated = new Set<string>()
    const seen = new Set<string>()

    for (const box of blocks) {
      const key = normalizeString(box.text)

      if (seen.has(key))
        repeated.add(key)

      seen.add(key)
    }

    return repeated
  }

  const quoteIndex = computed(() => {
    const page = readerStore.currentPage
    const quotes = new Map<string, Highlight[]>()

    if (page) {
      for (const quote of highlightsStore.highlights) {
        if (quote.bookId !== page.bookId || quote.pageNum !== page.pageNum)
          continue

        const text = normalizeString(quote.text)

        if (!quote.mangaAnchor && !text)
          continue

        // Unplaced lines only have a transient OCR index. Match their full text instead.
        const key = quote.mangaAnchor
          ? quote.mangaAnchor.endsWith(':0:0:0:0')
            ? `line:${quote.text.trim()}`
            : `box:${quote.mangaAnchor}:${quote.text.trim()}`
          : `text:${text}`
        const list = quotes.get(key) ?? []
        list.push(quote)
        quotes.set(key, list)
      }
    }

    return quotes
  })
  const repeated = computed(() => repeatedTexts(readerStore.currentPage?.ocrBlocks ?? []))

  function candidates(box: OcrBlock) {
    const index = quoteIndex.value

    const key = box.w && box.h ? `box:${mangaAnchor(box)}:${box.text.trim()}` : `line:${box.text.trim()}`

    return index.get(key) ?? index.get(`text:${normalizeString(box.text)}`) ?? []
  }

  function findQuote(box: OcrBlock) {
    const quotes = candidates(box)

    if (quotes.length !== 1)
      return null

    const quote = quotes[0]

    const hasRegion = Boolean(quote.mangaAnchor && box.w && box.h)

    return hasRegion || !repeated.value.has(normalizeString(box.text)) ? quote : null
  }

  const matchingQuote = computed(() => activeBubble.value ? findQuote(activeBubble.value) : null)
  const ambiguousQuotes = computed(() => activeBubble.value && !matchingQuote.value ? candidates(activeBubble.value) : [])
  const activeAnchor = computed(() => activeBubble.value ? mangaAnchor(activeBubble.value) : null)

  function getBubbleHighlightStyle(box: OcrBlock) {
    if (!box?.text || !settingsStore.highlightSavedQuotes)
      return {}

    const matching = findQuote(box)

    if (matching) {
      return {
        '--hl-bg': hexToRgba(matching.color || '#fde047', 0.25),
        '--hl-border': hexToRgba(matching.color || '#fde047', 0.8),
      }
    }

    return {}
  }

  return {
    activeBubble,
    activeAnchor,
    matchingQuote,
    ambiguousQuotes,
    bubbleReference,
    handleBubbleClick,
    handleBubblePointerDown,
    closeBubblePopover,
    handleBubblePopoverClick,
    getBoxStyle,
    getOuterNumberStyle,
    getBubbleHighlightStyle,
  }
}
