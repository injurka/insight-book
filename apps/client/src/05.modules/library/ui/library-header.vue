<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitPageHeader } from '~/02.kit/molecules/kit-page-header/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { GlobalActions } from '~/04.features/global-actions'

interface Props {
  langOptions: Array<{ label: string, value: string }>
  tagOptions?: Array<{ label: string, value: string }>
  showTagFilter?: boolean
  showMenuBtn?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  showTagFilter: false,
  showMenuBtn: true,
})

const emit = defineEmits<{
  (e: 'openMenu'): void
  (e: 'openUploadModal'): void
}>()

const search = defineModel<string>('search', { required: true })
const lang = defineModel<string>('lang', { required: true })
const tag = defineModel<string>('tag')

const authStore = useAuthStore()
const { t } = useI18n()
const isMobileFiltersOpen = ref(false)

const filterCount = computed(() => Number(lang.value !== 'all') + Number(props.showTagFilter && !!tag.value && tag.value !== 'all'))
</script>

<template>
  <header class="library-header">
    <KitPageHeader stable-actions title="Insight Book" :subtitle="t('library.headerSubtitle')">
      <template #navigation>
        <KitBtn
          v-if="showMenuBtn"
          class="mobile-menu-btn"
          :aria-label="t('library.menuTitle')"
          icon="mdi:menu"
          variant="text"
          @click="emit('openMenu')"
        />
      </template>
      <template #actions>
        <GlobalActions />
      </template>
    </KitPageHeader>

    <div class="header-bottom">
      <div class="search-wrapper">
        <KitInput
          v-model="search"
          :aria-label="t('library.searchPlaceholder')"
          :placeholder="t('library.searchPlaceholder')"
          icon="mdi:magnify"
          color="secondary"
          size="md"
          class="search-input"
        />

        <KitBtn
          class="mobile-filter-btn"
          :data-count="filterCount || undefined"
          :aria-label="t('library.filterCount', { count: filterCount })"
          :aria-expanded="isMobileFiltersOpen"
          :icon="isMobileFiltersOpen ? 'mdi:chevron-up' : 'mdi:tune-variant'"
          variant="tonal"
          color="secondary"
          @click="isMobileFiltersOpen = !isMobileFiltersOpen"
        />
        <KitBtn
          v-if="authStore.user"
          class="mobile-add-btn"
          icon="mdi:plus"
          :aria-label="t('library.addBook')"
          @click="emit('openUploadModal')"
        />
      </div>

      <div class="filters-and-actions" :class="{ 'is-open': isMobileFiltersOpen }">
        <KitSelect
          v-if="showTagFilter && tagOptions"
          v-model="tag!"
          :options="tagOptions"
          :aria-label="t('library.allTags')"
          icon="mdi:tag-outline"
          size="md"
          color="secondary"
          class="filter-select tag-select"
        />

        <KitSelect
          v-model="lang"
          :options="langOptions"
          icon="mdi:translate"
          size="md"
          color="secondary"
          :aria-label="t('library.selectLanguage')"
          class="filter-select lang-select"
        />

        <div class="spacer" />

        <div class="header-actions">
          <KitBtn
            v-if="authStore.user"
            icon="mdi:upload"
            color="primary"
            @click="emit('openUploadModal')"
          >
            {{ t('library.addBook') }}
          </KitBtn>
        </div>
      </div>
    </div>
  </header>
</template>

<style lang="scss" scoped>
.library-header {
  display: flex;
  flex-direction: column;
  gap: 24px;
  margin-bottom: 24px;

  .mobile-menu-btn {
    display: none;

    @include media-down(md) {
      display: flex;
    }
  }

  .header-bottom {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;

    .search-wrapper {
      width: 100%;
      min-width: 0;
      max-width: 400px;
      display: flex;
      gap: 8px;

      .search-input {
        min-width: 0;
        width: 100%;
      }

      .mobile-add-btn,
      .mobile-filter-btn {
        display: none;
      }
    }

    .filters-and-actions {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-grow: 1;

      .filter-select {
        flex-shrink: 0;
        &.lang-select {
          width: 160px;
        }
        &.tag-select {
          width: 200px;
        }
      }

      .spacer {
        flex-grow: 1;
      }

      .header-actions {
        display: flex;
        gap: 12px;
        align-items: center;
      }
    }

    @media (max-width: 760px) {
      flex-direction: column;
      align-items: stretch;
      gap: 12px;

      .search-wrapper {
        max-width: 100%;

        .mobile-add-btn,
        .mobile-filter-btn {
          display: inline-flex;
          flex-shrink: 0;
        }

        .mobile-filter-btn[data-count] {
          position: relative;

          &::after {
            content: attr(data-count);
            position: absolute;
            top: 1px;
            right: 1px;
            display: grid;
            place-items: center;
            width: 14px;
            height: 14px;
            border-radius: 50%;
            background: var(--fg-accent-color);
            color: var(--bg-primary-color);
            font-size: 10px;
            line-height: 1;
          }
        }
      }

      .filters-and-actions {
        display: none;
        flex-direction: column;
        align-items: stretch;
        background-color: var(--bg-secondary-color);
        padding: 16px;
        border-radius: 12px;
        border: 1px solid var(--border-secondary-color);
        gap: 12px;

        &.is-open {
          display: flex;
          animation: slideDown 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
        }

        .spacer {
          display: none;
        }

        .filter-select {
          width: 100% !important;
        }

        .header-actions {
          display: none;
        }
      }
    }
  }
}

@keyframes slideDown {
  from {
    opacity: 0;
    transform: translateY(-8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
