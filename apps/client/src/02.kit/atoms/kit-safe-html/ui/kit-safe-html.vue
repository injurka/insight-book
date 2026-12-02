<script setup lang="ts">
import type { SanitizeHtmlMode } from '~/01.shared/lib/sanitize-html'
import { computed } from 'vue'
import { sanitizeHtml } from '~/01.shared/lib/sanitize-html'

interface Props {
  html?: string | null
  tag?: string
  mode?: SanitizeHtmlMode
}

const props = withDefaults(defineProps<Props>(), {
  html: '',
  tag: 'div',
  mode: 'default',
})

const safeHtml = computed(() => sanitizeHtml(props.html, props.mode))
</script>

<template>
  <component
    :is="props.tag"
    v-html="safeHtml"
  />
</template>
