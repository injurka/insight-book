<script setup lang="ts">
import type { AnalysisHistoryItem } from '../../model'
import { AnalyzerHistory } from '@injurka/insight-book-analyzer-core'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'

interface Props {
  visible: boolean
  items: AnalysisHistoryItem[]
  activePlainText: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  'select': [item: AnalysisHistoryItem]
  'remove': [id: string]
  'clear': []
}>()

const { t } = useI18n()

function onSelectItem(item: AnalysisHistoryItem): void {
  emit('select', item)
  emit('update:visible', false)
}
</script>

<template>
  <KitDialog
    :visible="props.visible"
    :title="t('plugins.russian-analyzer.historyTitle')"
    icon="mdi:history"
    :max-width="580"
    :minimizable="false"
    @update:visible="emit('update:visible', $event)"
  >
    <AnalyzerHistory
      :items="items"
      :title="item => item.stressedText || item.plainText"
      :active="item => item.plainText === activePlainText"
      :empty="t('plugins.russian-analyzer.historyEmpty')"
      :remove="t('plugins.russian-analyzer.removeEntry')"
      @select="onSelectItem"
      @remove="emit('remove', $event)"
    >
      <template #default="{ item }">
        {{ item.cefrLevel }} {{ item.translation }}
      </template>
    </AnalyzerHistory>
    <KitBtn
      v-if="items.length"
      class="clear"
      variant="text"
      size="sm"
      color="error"
      prepend-icon="mdi:delete-outline"
      @click="emit('clear')"
    >
      {{ t('plugins.russian-analyzer.clearHistory') }}
    </KitBtn>
  </KitDialog>
</template>

<style scoped>
.clear {
  margin-top: 12px;
}
</style>
