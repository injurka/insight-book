import type { Ref } from 'vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type ScrollAreaOrientation = 'vertical' | 'horizontal' | 'both'

export interface ScrollAxisMetrics {
  canScroll: boolean
  thumbSize: number
  thumbOffset: number
}

interface UseScrollAreaOptions {
  viewportEl: Ref<HTMLElement | null>
  orientation: Ref<ScrollAreaOrientation>
  autoHide: Ref<boolean>
  minThumbSize?: number
  hideDelayMs?: number
  trackPadding?: number
}

const DEFAULT_MIN_THUMB_SIZE = 32
const DEFAULT_HIDE_DELAY_MS = 900
const DEFAULT_TRACK_PADDING = 6

function computeAxisMetrics(
  scrollSize: number,
  clientSize: number,
  scrollPos: number,
  minThumbSize: number,
  trackPadding: number,
): ScrollAxisMetrics {
  const maxScroll = scrollSize - clientSize

  if (maxScroll <= 1 || clientSize <= 0) {
    return {
      canScroll: false,
      thumbSize: 0,
      thumbOffset: 0,
    }
  }

  const trackSize = Math.max(0, clientSize - trackPadding * 2)
  const rawThumbSize = (clientSize / scrollSize) * trackSize
  const thumbSize = Math.min(trackSize, Math.max(minThumbSize, rawThumbSize))
  const maxThumbOffset = Math.max(0, trackSize - thumbSize)
  const ratio = Math.min(1, Math.max(0, scrollPos / maxScroll))
  const thumbOffset = ratio * maxThumbOffset

  return {
    canScroll: true,
    thumbSize,
    thumbOffset,
  }
}

function computeTrackJumpScroll(
  clickPos: number,
  trackSize: number,
  thumbSize: number,
  maxScroll: number,
): number | null {
  const maxThumbOffset = trackSize - thumbSize

  if (maxThumbOffset <= 0 || maxScroll <= 0)
    return null

  const targetOffset = Math.min(maxThumbOffset, Math.max(0, clickPos - thumbSize / 2))

  return (targetOffset / maxThumbOffset) * maxScroll
}

function getTrackClickGeometry(
  axis: 'vertical' | 'horizontal',
  el: HTMLElement,
  rect: DOMRect,
  event: PointerEvent,
) {
  if (axis === 'vertical') {
    return {
      trackSize: rect.height,
      clickPos: event.clientY - rect.top,
      maxScroll: el.scrollHeight - el.clientHeight,
      scrollProp: 'scrollTop' as const,
    }
  }

  return {
    trackSize: rect.width,
    clickPos: event.clientX - rect.left,
    maxScroll: el.scrollWidth - el.clientWidth,
    scrollProp: 'scrollLeft' as const,
  }
}

export function useScrollArea(options: UseScrollAreaOptions) {
  const minThumbSize = options.minThumbSize ?? DEFAULT_MIN_THUMB_SIZE
  const hideDelayMs = options.hideDelayMs ?? DEFAULT_HIDE_DELAY_MS
  const trackPadding = options.trackPadding ?? DEFAULT_TRACK_PADDING

  const vertical = ref<ScrollAxisMetrics>({
    canScroll: false,
    thumbSize: 0,
    thumbOffset: 0,
  })
  const horizontal = ref<ScrollAxisMetrics>({
    canScroll: false,
    thumbSize: 0,
    thumbOffset: 0,
  })

  const isHovered = ref(false)
  const isScrolling = ref(false)
  const draggingAxis = ref<'vertical' | 'horizontal' | null>(null)

  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let rafId: number | null = null
  let resizeObserver: ResizeObserver | null = null
  let mutationObserver: MutationObserver | null = null
  let dragStartPointer = 0
  let dragStartScroll = 0

  const showVertical = computed(() => {
    const allowed = options.orientation.value === 'vertical' || options.orientation.value === 'both'

    return allowed && vertical.value.canScroll
  })

  const showHorizontal = computed(() => {
    const allowed = options.orientation.value === 'horizontal' || options.orientation.value === 'both'

    return allowed && horizontal.value.canScroll
  })

  const isVisible = computed(() => {
    if (!options.autoHide.value)
      return true

    return isHovered.value || isScrolling.value || draggingAxis.value !== null
  })

  function updateMetrics() {
    const el = options.viewportEl.value

    if (!el)
      return

    vertical.value = computeAxisMetrics(
      el.scrollHeight,
      el.clientHeight,
      el.scrollTop,
      minThumbSize,
      trackPadding,
    )
    horizontal.value = computeAxisMetrics(
      el.scrollWidth,
      el.clientWidth,
      el.scrollLeft,
      minThumbSize,
      trackPadding,
    )
  }

  function scheduleUpdate() {
    if (rafId !== null)
      return

    rafId = requestAnimationFrame(() => {
      rafId = null
      updateMetrics()
    })
  }

  function bumpScrollActivity() {
    isScrolling.value = true

    if (hideTimer !== null)
      clearTimeout(hideTimer)

    hideTimer = setTimeout(() => {
      isScrolling.value = false
      hideTimer = null
    }, hideDelayMs)
  }

  function handleScroll() {
    updateMetrics()
    bumpScrollActivity()
  }

  function handleThumbPointerDown(axis: 'vertical' | 'horizontal', event: PointerEvent) {
    const el = options.viewportEl.value

    if (!el || event.button !== 0)
      return

    event.preventDefault()
    event.stopPropagation()

    draggingAxis.value = axis
    dragStartPointer = axis === 'vertical' ? event.clientY : event.clientX
    dragStartScroll = axis === 'vertical' ? el.scrollTop : el.scrollLeft

    const target = event.currentTarget as HTMLElement | null
    target?.setPointerCapture?.(event.pointerId)
  }

  function handleThumbPointerMove(axis: 'vertical' | 'horizontal', event: PointerEvent) {
    if (draggingAxis.value !== axis)
      return

    const el = options.viewportEl.value

    if (!el)
      return

    const isVertical = axis === 'vertical'
    const clientSize = isVertical ? el.clientHeight : el.clientWidth
    const scrollSize = isVertical ? el.scrollHeight : el.scrollWidth
    const maxScroll = scrollSize - clientSize
    const metrics = isVertical ? vertical.value : horizontal.value
    const trackSize = Math.max(0, clientSize - trackPadding * 2)
    const maxThumbOffset = trackSize - metrics.thumbSize

    if (maxScroll <= 0 || maxThumbOffset <= 0)
      return

    const pointerPos = isVertical ? event.clientY : event.clientX
    const deltaPointer = pointerPos - dragStartPointer
    const nextScroll = dragStartScroll + (deltaPointer / maxThumbOffset) * maxScroll

    if (isVertical)
      el.scrollTop = nextScroll
    else
      el.scrollLeft = nextScroll
  }

  function handleThumbPointerUp(event: PointerEvent) {
    if (!draggingAxis.value)
      return

    const target = event.currentTarget as HTMLElement | null

    if (target?.hasPointerCapture?.(event.pointerId))
      target.releasePointerCapture(event.pointerId)

    draggingAxis.value = null
    bumpScrollActivity()
  }

  function handleTrackPointerDown(axis: 'vertical' | 'horizontal', event: PointerEvent) {
    const el = options.viewportEl.value
    const trackEl = event.currentTarget as HTMLElement | null

    if (!el || !trackEl || event.button !== 0 || event.target !== trackEl)
      return

    event.preventDefault()

    const { trackSize, clickPos, maxScroll, scrollProp } = getTrackClickGeometry(
      axis,
      el,
      trackEl.getBoundingClientRect(),
      event,
    )
    const thumbSize = axis === 'vertical' ? vertical.value.thumbSize : horizontal.value.thumbSize
    const targetScroll = computeTrackJumpScroll(
      clickPos,
      trackSize,
      thumbSize,
      maxScroll,
    )

    if (targetScroll === null)
      return

    el[scrollProp] = targetScroll
    bumpScrollActivity()
  }

  function connectObservers(el: HTMLElement | null) {
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()

    if (!el)
      return

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleUpdate)
      resizeObserver.observe(el)

      if (el.firstElementChild)
        resizeObserver.observe(el.firstElementChild)
    }

    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(scheduleUpdate)
      mutationObserver.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      })
    }

    updateMetrics()
  }

  watch(options.viewportEl, el => connectObservers(el))

  onMounted(() => {
    connectObservers(options.viewportEl.value)
  })

  onBeforeUnmount(() => {
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()

    if (hideTimer !== null)
      clearTimeout(hideTimer)

    if (rafId !== null)
      cancelAnimationFrame(rafId)
  })

  return {
    vertical,
    horizontal,
    showVertical,
    showHorizontal,
    isVisible,
    isHovered,
    draggingAxis,
    updateMetrics,
    handleScroll,
    handleThumbPointerDown,
    handleThumbPointerMove,
    handleThumbPointerUp,
    handleTrackPointerDown,
  }
}
