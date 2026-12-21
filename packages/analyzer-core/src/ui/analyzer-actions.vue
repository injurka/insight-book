<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn } from '@injurka/insight-book-ui-kit'

interface Props { copied: boolean, playing: boolean, loading?: boolean, copyLabel: string, listenLabel: string }
defineProps<Props>()
const emit = defineEmits<{ copy: [], speak: [] }>()
</script>

<template>
  <div class="actions">
    <slot />
    <KitBtn
      size="sm"
      icon
      variant="subtle"
      :aria-label="copyLabel"
      @click="emit('copy')"
    >
      <Icon :icon="copied ? 'mdi:check' : 'mdi:content-copy'" />
    </KitBtn>
    <KitBtn
      size="sm"
      :loading="loading"
      :aria-pressed="playing"
      @click="emit('speak')"
    >
      <Icon :icon="playing ? 'mdi:stop' : 'mdi:volume-high'" />{{ listenLabel }}
    </KitBtn>
  </div>
</template>

<style scoped>
.actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
