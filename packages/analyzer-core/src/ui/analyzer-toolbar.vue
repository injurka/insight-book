<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn, KitChipGroup } from '@injurka/insight-book-ui-kit'
import { useI18n } from 'vue-i18n'

interface Props { prefix: string, mode: 'hierarchy' | 'linear', zoom: string | number, fullscreen: boolean, fullscreenLabel: string }
const props = defineProps<Props>()
const emit = defineEmits<{ mode: [value: 'hierarchy' | 'linear'], zoomIn: [], zoomOut: [], fit: [], fullscreen: [] }>()
const { t } = useI18n()
const label = (key: string) => t(`${props.prefix}.${key}`)
</script>

<template>
  <div class="controls">
    <KitChipGroup :model-value="mode" :items="[{ value: 'hierarchy', label: label('viewHierarchyShort') }, { value: 'linear', label: label('viewLinearShort') }]" @update:model-value="emit('mode', $event === 'linear' ? 'linear' : 'hierarchy')" />
    <slot />
    <div v-if="mode === 'hierarchy'" class="zoom">
      <KitBtn
        icon
        size="sm"
        variant="ghost"
        :aria-label="label('zoomOut')"
        @click="emit('zoomOut')"
      >
        <Icon icon="mdi:minus" />
      </KitBtn>
      <KitBtn
        size="sm"
        variant="subtle"
        :aria-label="`${label('resetViewport')} ${zoom}`"
        @click="emit('fit')"
      >
        {{ zoom }} <Icon icon="mdi:fit-to-screen-outline" />
      </KitBtn>
      <KitBtn
        icon
        size="sm"
        variant="ghost"
        :aria-label="label('zoomIn')"
        @click="emit('zoomIn')"
      >
        <Icon icon="mdi:plus" />
      </KitBtn>
    </div>
    <KitBtn
      size="sm"
      icon
      variant="subtle"
      :aria-label="fullscreenLabel"
      @click="emit('fullscreen')"
    >
      <Icon :icon="fullscreen ? 'mdi:fullscreen-exit' : 'mdi:fullscreen'" />
    </KitBtn>
  </div>
</template>

<style scoped>
.controls,
.zoom {
  display: flex;
  align-items: center;
  gap: 6px;
}
.controls {
  flex-wrap: wrap;
}
</style>
