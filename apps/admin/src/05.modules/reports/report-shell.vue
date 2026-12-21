<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { KitBtn, KitError, KitPageHeader, KitSkeleton } from '@injurka/insight-book-ui-kit'

interface Props { title: string, subtitle: string, loading: boolean, error: string, refreshing?: boolean }
defineProps<Props>()
defineEmits<{ refresh: [] }>()
</script>

<template>
  <div class="report-page">
    <KitPageHeader :title="title" :subtitle="subtitle">
      <template #actions>
        <slot name="controls" />
        <KitBtn
          variant="outline"
          size="sm"
          :loading="loading || refreshing"
          @click="$emit('refresh')"
        >
          <Icon v-if="!loading" icon="mdi:refresh" />Обновить
        </KitBtn>
      </template>
    </KitPageHeader>
    <KitError v-if="error" :message="error" />
    <KitSkeleton v-else-if="loading" height="260px" />
    <slot v-else />
  </div>
</template>
