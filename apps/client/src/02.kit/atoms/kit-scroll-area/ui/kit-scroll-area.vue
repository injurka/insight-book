<script setup lang="ts">
import type { CSSProperties } from 'vue'
import type { ScrollAreaOrientation } from '../composables/use-scroll-area'
import { computed, onBeforeUnmount, toRef, useTemplateRef, watch } from 'vue'
import { useScrollArea } from '../composables/use-scroll-area'

interface Props {
  orientation?: ScrollAreaOrientation
  autoHide?: boolean
  size?: 'sm' | 'md'
  viewportClass?: string
  viewportStyle?: CSSProperties
}

const props = withDefaults(defineProps<Props>(), {
  orientation: 'vertical',
  autoHide: true,
  size: 'md',
})
const emit = defineEmits<{
  scroll: [event: Event]
}>()
const viewportModel = defineModel<HTMLElement | null>('viewport', { default: null })

const viewportEl = useTemplateRef<HTMLElement>('viewportRefEl')
const {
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
} = useScrollArea({
  viewportEl,
  orientation: toRef(props, 'orientation'),
  autoHide: toRef(props, 'autoHide'),
})

defineExpose({
  viewportEl,
  scrollTo,
  update: updateMetrics,
})

const verticalThumbStyle = computed<CSSProperties>(() => ({
  '--scroll-thumb-size': `${vertical.value.thumbSize}px`,
  '--scroll-thumb-offset': `${vertical.value.thumbOffset}px`,
}))
const horizontalThumbStyle = computed<CSSProperties>(() => ({
  '--scroll-thumb-size': `${horizontal.value.thumbSize}px`,
  '--scroll-thumb-offset': `${horizontal.value.thumbOffset}px`,
}))

watch(viewportEl, (el) => {
  viewportModel.value = el
}, { immediate: true })

function onViewportScroll(event: Event) {
  handleScroll()
  emit('scroll', event)
}
function scrollTo(options: ScrollToOptions) {
  viewportEl.value?.scrollTo(options)
}

onBeforeUnmount(() => {
  viewportModel.value = null
})
</script>

<template>
  <div
    class="kit-scroll-area"
    :class="[
      `kit-scroll-area--size-${size}`,
      `kit-scroll-area--orientation-${orientation}`,
      {
        'is-visible': isVisible,
        'is-dragging': draggingAxis !== null,
      },
    ]"
    @pointerenter="isHovered = true"
    @pointerleave="isHovered = false"
  >
    <div
      ref="viewportRefEl"
      class="kit-scroll-area__viewport"
      :class="viewportClass"
      :style="viewportStyle"
      @scroll.passive="onViewportScroll"
    >
      <slot />
    </div>

    <div
      v-if="showVertical"
      class="kit-scroll-area__track kit-scroll-area__track--vertical"
      :class="{ 'is-dragging': draggingAxis === 'vertical' }"
      aria-hidden="true"
      @pointerdown="handleTrackPointerDown('vertical', $event)"
    >
      <div
        class="kit-scroll-area__thumb kit-scroll-area__thumb--vertical"
        :style="verticalThumbStyle"
        @pointerdown="handleThumbPointerDown('vertical', $event)"
        @pointermove="handleThumbPointerMove('vertical', $event)"
        @pointerup="handleThumbPointerUp"
        @pointercancel="handleThumbPointerUp"
      />
    </div>

    <div
      v-if="showHorizontal"
      class="kit-scroll-area__track kit-scroll-area__track--horizontal"
      :class="{ 'is-dragging': draggingAxis === 'horizontal' }"
      aria-hidden="true"
      @pointerdown="handleTrackPointerDown('horizontal', $event)"
    >
      <div
        class="kit-scroll-area__thumb kit-scroll-area__thumb--horizontal"
        :style="horizontalThumbStyle"
        @pointerdown="handleThumbPointerDown('horizontal', $event)"
        @pointermove="handleThumbPointerMove('horizontal', $event)"
        @pointerup="handleThumbPointerUp"
        @pointercancel="handleThumbPointerUp"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.kit-scroll-area {
  --scroll-track-inset: 3px;
  --scroll-track-padding: 4px;
  --scroll-track-thickness: 10px;
  --scroll-thumb-inset: 2px;
  --scroll-thumb-thickness: 4px;
  --scroll-thumb-thickness-active: 6px;
  --scroll-thumb-bg: rgba(var(--fg-secondary-color-rgb, 112, 107, 110), 0.32);
  --scroll-thumb-bg-hover: rgba(var(--fg-secondary-color-rgb, 112, 107, 110), 0.56);
  --scroll-thumb-bg-active: rgba(var(--fg-accent-color-rgb, 225, 96, 50), 0.82);
  --scroll-track-bg-hover: rgba(var(--fg-secondary-color-rgb, 112, 107, 110), 0.08);

  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;

  &--size-sm {
    --scroll-track-inset: 2px;
    --scroll-track-thickness: 8px;
    --scroll-thumb-inset: 2px;
    --scroll-thumb-thickness: 4px;
    --scroll-thumb-thickness-active: 4px;
  }

  &__viewport {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    width: 100%;
    height: 100%;
    max-height: inherit;
    border-radius: inherit;
    scrollbar-width: none;
    -ms-overflow-style: none;

    &::-webkit-scrollbar {
      display: none;
      width: 0;
      height: 0;
    }
  }

  &--orientation-vertical > &__viewport {
    overflow-y: auto;
    overflow-x: hidden;
  }

  &--orientation-horizontal > &__viewport {
    overflow-x: auto;
    overflow-y: hidden;
  }

  &--orientation-both > &__viewport {
    overflow: auto;
  }

  &__track {
    position: absolute;
    z-index: 10;
    border-radius: 999px;
    background-color: transparent;
    opacity: 0;
    pointer-events: none;
    user-select: none;
    touch-action: none;
    transition:
      opacity 0.2s ease,
      background-color 0.2s ease;

    &--vertical {
      top: var(--scroll-track-padding);
      bottom: var(--scroll-track-padding);
      right: var(--scroll-track-inset);
      width: var(--scroll-track-thickness);
    }

    &--horizontal {
      left: var(--scroll-track-padding);
      right: var(--scroll-track-padding);
      bottom: var(--scroll-track-inset);
      height: var(--scroll-track-thickness);
    }

    &:hover,
    &.is-dragging {
      background-color: var(--scroll-track-bg-hover);
    }
  }

  &.is-visible > &__track,
  &.is-dragging > &__track {
    opacity: 1;
    pointer-events: auto;
  }

  &__thumb {
    position: absolute;
    border-radius: 999px;
    background-color: var(--scroll-thumb-bg);
    cursor: grab;
    transition:
      background-color 0.18s ease,
      width 0.16s ease,
      height 0.16s ease;
    will-change: transform;

    &--vertical {
      top: var(--scroll-thumb-inset);
      left: 50%;
      width: var(--scroll-thumb-thickness);
      height: var(--scroll-thumb-size, 32px);
      transform: translate3d(-50%, var(--scroll-thumb-offset, 0px), 0);
    }

    &--horizontal {
      left: var(--scroll-thumb-inset);
      top: 50%;
      height: var(--scroll-thumb-thickness);
      width: var(--scroll-thumb-size, 32px);
      transform: translate3d(var(--scroll-thumb-offset, 0px), -50%, 0);
    }
  }

  &__track:hover &__thumb--vertical,
  &__track.is-dragging &__thumb--vertical {
    width: var(--scroll-thumb-thickness-active);
  }

  &__track:hover &__thumb--horizontal,
  &__track.is-dragging &__thumb--horizontal {
    height: var(--scroll-thumb-thickness-active);
  }

  &__track:hover &__thumb {
    background-color: var(--scroll-thumb-bg-hover);
  }

  &__track.is-dragging &__thumb {
    cursor: grabbing;
    background-color: var(--scroll-thumb-bg-active);
  }
}
</style>
