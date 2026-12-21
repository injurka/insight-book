<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  min?: number
  max?: number
  step: number
  label: string
}
const props = withDefaults(defineProps<Props>(), { min: 0, max: 100 })
const value = defineModel<number>({ required: true })
const fill = computed(() => Math.max(0, Math.min(100, (value.value - props.min) / (props.max - props.min) * 100)))
</script>

<template>
  <input
    v-model.number="value"
    class="kit-slider"
    type="range"
    :aria-label="label"
    :min="min"
    :max="max"
    :step="step"
    :style="{ '--fill': `${fill}%` }"
  >
</template>

<style scoped>
.kit-slider {
  width: 100%;
  min-width: 0;
  height: 28px;
  margin: 0;
  cursor: pointer;
  appearance: none;
  background: linear-gradient(to right, var(--fg-accent-color) var(--fill), var(--border-primary-color) var(--fill))
    center / 100% 4px no-repeat;
  accent-color: var(--fg-accent-color);
}
.kit-slider::-webkit-slider-thumb {
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--fg-accent-color);
}
.kit-slider::-moz-range-thumb {
  background: var(--fg-accent-color);
  border: none;
}
.kit-slider:focus-visible {
  outline: 2px solid var(--fg-accent-color);
}
</style>
