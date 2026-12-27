<script setup lang="ts">
import type { BookCacheStat } from '../../../model'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { formatBytes, formatNumber, formatPagesList } from '~/03.domain/storage/formatters'

interface Props {
  book: BookCacheStat
  isDeleting?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  isDeleting: false,
})

const emit = defineEmits<{
  (e: 'delete', bookId: string): void
}>()

const { t } = useI18n()

const offlinePercent = computed(() => {
  if (props.book.totalPages <= 0)
    return 0

  const count = props.book.cachedPages.length
  const percent = Math.round((count / props.book.totalPages) * 100)

  if (count > 0 && percent === 0)
    return '<1'

  if (count < props.book.totalPages && percent === 100)
    return '>99'

  return Math.min(100, percent)
})

const hasCachedPages = computed(() => props.book.cachedPages.length > 0)

const pageDetails = computed(() => [
  t('settings.offlineAvailable', { percent: offlinePercent.value }),
  `${t('settings.cachePages')} ${props.book.cachedPages.length} / ${props.book.totalPages}`,
  hasCachedPages.value
    ? `${t('settings.pageNumbers')}: ${formatPagesList(props.book.cachedPages)}`
    : t('settings.noSavedPages'),
])

function handleDelete() {
  emit('delete', props.book.id)
}
</script>

<template>
  <div class="book-cache-item">
    <div class="item-main-row">
      <div class="book-icon-wrapper">
        <Icon icon="mdi:book-open-page-variant-outline" class="book-icon" />
      </div>

      <div class="book-info">
        <div class="book-title-row">
          <h4 class="book-title" :title="book.title">
            {{ book.title }}
          </h4>
        </div>

        <div class="badges-row">
          <div class="stat-badge is-primary">
            <Icon icon="mdi:database-outline" />
            <span>{{ formatBytes(book.sizeBytes) }}</span>
          </div>

          <div v-if="book.analysesCount > 0" class="stat-badge is-ai">
            <Icon icon="mdi:robot-outline" />
            <span>{{ t('settings.cacheAiAnalyses') }} <b>{{ formatNumber(book.analysesCount) }}</b></span>
          </div>

          <KitTooltip placement="top" open-on-click>
            <button
              type="button"
              class="stat-badge pages-button"
              :class="hasCachedPages ? 'is-pages' : 'is-subtle'"
              :aria-label="pageDetails.join('. ')"
            >
              <Icon icon="mdi:file-document-outline" />
              <b>{{ offlinePercent }}%</b>
            </button>
            <template #content>
              <div v-for="line in pageDetails" :key="line">
                {{ line }}
              </div>
            </template>
          </KitTooltip>

          <KitTooltip v-if="book.imagesCount > 0" text="Кэшированные иллюстрации" placement="top">
            <div class="stat-badge is-media">
              <Icon icon="mdi:image-outline" />
              <span><b>{{ book.imagesCount }}</b></span>
            </div>
          </KitTooltip>

          <KitTooltip v-if="book.ttsCount > 0" text="Кэшированные аудио-фрагменты (озвучка)" placement="top">
            <div class="stat-badge is-media">
              <Icon icon="mdi:volume-high" />
              <span><b>{{ book.ttsCount }}</b></span>
            </div>
          </KitTooltip>

          <KitTooltip v-if="book.dictPagesCount > 0" text="Кэшированные словари для страниц" placement="top">
            <div class="stat-badge is-media">
              <Icon icon="mdi:translate" />
              <span><b>{{ book.dictPagesCount }}</b></span>
            </div>
          </KitTooltip>
        </div>
      </div>

      <div class="book-actions">
        <KitTooltip :text="t('settings.clearBookCacheTooltip', 'Очистить кэш книги')" placement="top">
          <KitBtn
            icon="mdi:delete-outline"
            variant="tonal"
            color="error"
            size="sm"
            class="delete-btn"
            :disabled="isDeleting"
            @click="handleDelete"
          />
        </KitTooltip>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.book-cache-item {
  background: var(--bg-primary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 14px;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: all 0.2s ease;

  &:hover {
    border-color: var(--border-accent-color);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04);
  }
}

.item-main-row {
  display: flex;
  align-items: center;
  gap: 14px;

  @include media-down(xs) {
    align-items: flex-start;
  }
}

.book-icon-wrapper {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.12);
  color: var(--fg-accent-color);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.3rem;
  flex-shrink: 0;
}

.book-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;

  .book-title-row {
    display: flex;
    align-items: center;
    gap: 8px;

    .book-title {
      margin: 0;
      font-size: 1.05rem;
      font-weight: 600;
      color: var(--fg-primary-color);
      line-height: 1.35;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;

      @include media-down(xs) {
        white-space: normal;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
      }
    }
  }
}

.badges-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;

  .stat-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 6px;
    font-size: 0.8rem;
    color: var(--fg-secondary-color);
    background: var(--bg-secondary-color);
    border: 1px solid var(--border-secondary-color);
    white-space: nowrap;

    svg {
      font-size: 0.95rem;
    }

    b {
      color: var(--fg-primary-color);
      font-weight: 600;
    }

    &.is-primary {
      color: var(--fg-primary-color);
      font-weight: 500;
    }

    &.is-ai {
      background: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.08);
      border-color: rgba(var(--bg-accent-color-rgb, 201, 117, 222), 0.2);
      color: var(--fg-accent-color);
    }

    &.pages-button {
      font-family: inherit;
      line-height: inherit;
      cursor: pointer;
    }

    &.is-pages {
      background: rgba(56, 189, 248, 0.08);
      border-color: rgba(56, 189, 248, 0.2);
      color: #38bdf8;
    }

    &.is-subtle {
      opacity: 0.75;
      font-size: 0.75rem;
    }

    &.is-media {
      padding: 3px 7px;
    }
  }
}

.book-actions {
  flex-shrink: 0;

  .delete-btn {
    opacity: 0.7;
    transition: all 0.2s ease;

    &:hover:not(:disabled) {
      opacity: 1;
    }
  }
}
</style>
