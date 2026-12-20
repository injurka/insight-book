<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { useAnalysisStore } from '~/01.shared/store/analysis/analysis.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitCheckbox } from '~/02.kit/atoms/kit-checkbox/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'

const analysisStore = useAnalysisStore()
const networkStore = useNetworkStore()
const toast = useToast()
const { t } = useI18n()

function startPageAnalysis() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  analysisStore.isPageAnalysisSetupModalOpen = false

  if (analysisStore.isManualPageAnalysisActive) {
    analysisStore.isPageAnalysisModalOpen = true
  }
  else {
    analysisStore.analyzeWholePage({
      sentences: analysisStore.pageActionOpts.sentences,
      words: analysisStore.pageActionOpts.words,
      ttsSentences: analysisStore.pageActionOpts.ttsSentences,
      ttsWords: analysisStore.pageActionOpts.ttsWords,
    }, false)
  }
}
</script>

<template>
  <KitDialog
    v-model:visible="analysisStore.isPageAnalysisSetupModalOpen"
    :title="t('reader.analyzePage')"
    :max-width="400"
    :minimizable="false"
    icon="mdi:robot-outline"
  >
    <div class="analysis-setup-content">
      <div class="settings-group">
        <div class="group-header">
          <Icon icon="mdi:text-search" class="item-icon" /> {{ t('reader.textAnalysis') }}
        </div>
        <KitCheckbox v-model="analysisStore.pageActionOpts.sentences" :label="t('bookInfo.sentences')" />
        <KitCheckbox v-model="analysisStore.pageActionOpts.words" :label="t('analysis.words')" />
      </div>

      <div class="settings-group">
        <div class="group-header">
          <Icon icon="mdi:headphones" class="item-icon" /> {{ t('reader.voiceTts') }}
        </div>
        <KitCheckbox v-model="analysisStore.pageActionOpts.ttsSentences" :label="t('bookInfo.sentences')" />
        <KitCheckbox v-model="analysisStore.pageActionOpts.ttsWords" :label="t('analysis.words')" />
      </div>

      <KitBtn
        class="start-btn"
        color="primary"
        @click="startPageAnalysis"
      >
        <Icon icon="mdi:play" class="btn-icon" />
        {{ t('reader.startAnalysis') }}
      </KitBtn>
    </div>
  </KitDialog>
</template>

<style lang="scss" scoped>
.analysis-setup-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 8px;

  .settings-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px;
    border: 1px solid var(--border-secondary-color);
    border-radius: 12px;
    background-color: var(--bg-secondary-color);
  }

  .group-header {
    font-weight: 500;
    font-size: 0.95rem;
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 4px;
    padding: 0 4px;
    color: var(--fg-primary-color);

    .item-icon {
      font-size: 1.2rem;
      box-sizing: content-box;
      padding: 6px;
      border-radius: 9px;
      color: var(--fg-accent-color);
      background-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.1);
    }
  }

  :deep(.kit-checkbox) {
    box-sizing: border-box;
    width: 100%;
    min-height: 38px;
    padding: 8px 10px;
    gap: 10px;
    border: 1px solid transparent;
    border-radius: 9px;
    transition:
      background-color 0.2s ease,
      border-color 0.2s ease;

    &:hover {
      border-color: var(--border-secondary-color);
      background-color: var(--bg-primary-color);
    }

    &[aria-checked='true'] {
      border-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.24);
      background-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.08);
    }

    .checkbox-box {
      margin-left: 0;
    }

    .checkbox-label {
      flex: 1;
      margin-left: 0;
      font-weight: 500;
    }
  }

  .start-btn {
    width: 100%;
    margin-top: 2px;

    .btn-icon {
      margin-right: 6px;
    }
  }
}
.settings-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;

  :deep(.kit-checkbox) {
    .checkbox-box {
      margin-left: 2px;
    }

    .checkbox-label {
      margin-left: 6px;
      font-weight: 500;
    }
  }
}
</style>
