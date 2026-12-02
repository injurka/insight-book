<script setup lang="ts">
import type { KitSelectOption } from '~/02.kit/molecules/kit-select/ui'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitPageHeader } from '~/02.kit/molecules/kit-page-header/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { GlobalActions } from '~/04.features/global-actions'

interface Props {
  searchQuery: string
  selectedLanguage: string
  languageOptions: KitSelectOption[]
}

const props = defineProps<Props>()

const emit = defineEmits<{
  'update:searchQuery': [value: string]
  'update:selectedLanguage': [value: string]
  'startRandomPractice': []
}>()

const router = useRouter()
const { t } = useI18n()
</script>

<template>
  <header class="notebook-header">
    <KitPageHeader :title="t('notebook.title')" :subtitle="t('notebook.headerSubtitle')">
      <template #navigation>
        <KitBtn icon="mdi:arrow-left" variant="text" @click="router.back()" />
      </template>
      <template #actions>
        <GlobalActions hide-notebook />
      </template>
    </KitPageHeader>

    <div class="header-bottom">
      <div class="search-wrapper">
        <KitInput
          :model-value="props.searchQuery"
          :placeholder="t('notebook.searchPlaceholder')"
          icon="mdi:magnify"
          color="secondary"
          class="search-input"
          clearable
          @update:model-value="emit('update:searchQuery', String($event ?? ''))"
        />
      </div>

      <div class="header-controls">
        <KitSelect
          :model-value="props.selectedLanguage"
          :options="props.languageOptions"
          :aria-label="t('library.allLanguages')"
          icon="mdi:translate"
          color="secondary"
          class="lang-select"
          @update:model-value="emit('update:selectedLanguage', String($event ?? 'all'))"
        />
        <KitBtn
          icon="mdi:gamepad-variant"
          variant="tonal"
          color="success"
          class="practice-btn"
          @click="emit('startRandomPractice')"
        >
          {{ t('notebook.practiceRandom') }}
        </KitBtn>
      </div>
    </div>
  </header>
</template>

<style lang="scss" scoped>
.notebook-header {
  display: flex;
  flex-direction: column;
  gap: 24px;
  margin-bottom: 24px;

  .header-bottom {
    display: flex;
    gap: 12px;
    align-items: center;

    @include media-down(sm) {
      flex-direction: column;
      align-items: stretch;
    }

    .search-wrapper {
      flex: 1;
      min-width: 0;
    }

    .header-controls {
      display: flex;
      gap: 12px;
      align-items: center;
      flex-shrink: 0;

      @include media-down(sm) {
        width: 100%;
      }
    }

    .lang-select {
      min-width: 150px;
      flex-shrink: 0;

      @include media-down(sm) {
        flex: 1;
        min-width: 0;
      }
    }

    .practice-btn {
      flex-shrink: 0;
    }
  }
}
</style>
