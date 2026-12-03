<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitDropdown } from '~/02.kit/molecules/kit-dropdown/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useLibraryStore } from '~/05.modules/library'
import BookTranslationMetrics from './book-translation-metrics.vue'

const libraryStore = useLibraryStore()
const { t } = useI18n()
const isMobile = useMediaQuery('(max-width: 599px)')
const detailsId = useId()
const trigger = useTemplateRef<InstanceType<typeof KitBtn>>('trigger')
const showStats = ref(false)

watch(isMobile, () => {
  showStats.value = false
})

watch(showStats, async (isOpen) => {
  if (!isOpen) {
    await nextTick()
    trigger.value?.$el.focus()
  }
})
</script>

<template>
  <template v-if="libraryStore.currentBookInfo?.stats?.totalSentences || libraryStore.currentBookInfo?.totalPages">
    <template v-if="isMobile">
      <KitBtn
        ref="trigger"
        class="translation-trigger"
        variant="text"
        size="sm"
        icon="mdi:earth"
        :aria-label="t('globalAiCache')"
        aria-haspopup="dialog"
        :aria-expanded="showStats"
        :aria-controls="showStats ? detailsId : undefined"
        @click="showStats = true"
      />
      <KitDialog
        :id="detailsId"
        v-model:visible="showStats"
        :title="t('globalAiCache')"
        :resizable="false"
        :minimizable="false"
      >
        <BookTranslationMetrics />
      </KitDialog>
    </template>
    <KitDropdown
      v-else
      v-model="showStats"
      placement="bottom-end"
      width="min(360px, calc(100vw - 24px))"
      :close-on-content-click="false"
    >
      <template #activator>
        <KitTooltip :text="t('globalAiCache')" placement="top">
          <KitBtn
            ref="trigger"
            class="translation-trigger"
            variant="text"
            size="sm"
            icon="mdi:earth"
            :aria-label="t('globalAiCache')"
            :aria-expanded="showStats"
            :aria-controls="showStats ? detailsId : undefined"
          />
        </KitTooltip>
      </template>
      <section :id="detailsId" class="translation-popover" :aria-labelledby="`${detailsId}-title`">
        <div class="popover-header">
          <h3 :id="`${detailsId}-title`">
            {{ t('globalAiCache') }}
          </h3>
          <KitBtn
            variant="text"
            size="sm"
            icon="mdi:close"
            :aria-label="t('kit.dialog.close')"
            @click="showStats = false"
          />
        </div>
        <BookTranslationMetrics />
      </section>
    </KitDropdown>
  </template>
</template>

<style lang="scss" scoped>
.translation-trigger {
  color: var(--fg-secondary-color);

  &:hover,
  &[aria-expanded='true'] {
    color: var(--fg-primary-color);
  }

  @media (pointer: coarse) {
    width: 44px;
    height: 44px;
  }
}
.translation-popover {
  padding: 4px;
  max-height: min(480px, calc(100dvh - 32px));
  overflow-y: auto;
}
.popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;

  h3 {
    font-size: 0.95rem;
    line-height: 1.4;
    margin: 0;
    font-weight: 600;
  }
}
</style>
