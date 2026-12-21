<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef, watch } from 'vue'

export interface Props {
  modelValue?: string | null
  placeholder?: string
  disabled?: boolean
  rows?: number | string
  autoGrow?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '',
  disabled: false,
  rows: 3,
  autoGrow: false,
})
const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const textareaEl = useTemplateRef<HTMLTextAreaElement>('textareaEl')

defineExpose({
  focus: () => textareaEl.value?.focus(),
  select: () => textareaEl.value?.select(),
})

watch(() => props.modelValue, () => {
  if (props.autoGrow)
    void nextTick(resize)
})

function resize() {
  const el = textareaEl.value

  if (!el || !props.autoGrow)
    return

  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
}
function onInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  emit('update:modelValue', target.value)

  if (props.autoGrow)
    resize()
}

onMounted(() => {
  if (props.autoGrow)
    resize()
})
</script>

<template>
  <textarea
    ref="textareaEl"
    class="textarea"
    :class="{ 'auto-grow': autoGrow }"
    :value="props.modelValue ?? ''"
    :placeholder="placeholder"
    :disabled="disabled"
    :rows="Number(rows)"
    v-bind="$attrs"
    @input="onInput"
  />
</template>

<style scoped>
.textarea {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border-secondary-color, #d9d1c7);
  border-radius: 7px;
  background-color: var(--bg-primary-color, #f3efe9);
  color: var(--fg-primary-color, #4a443c);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.45;
  resize: vertical;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.auto-grow {
  overflow-y: hidden;
  resize: none;
}

.textarea::placeholder {
  color: var(--fg-tertiary-color, #a79c8e);
}

.textarea:focus {
  outline: none;
  border-color: var(--border-focus-color, #4b8266);
  box-shadow: 0 0 0 2px var(--bg-accent-overlay-color, rgba(75, 130, 102, 0.2));
}

.textarea:disabled {
  background-color: var(--bg-disabled-color, #e8e2d9);
  color: var(--fg-disabled-color, #8e867b);
  cursor: not-allowed;
}
</style>
