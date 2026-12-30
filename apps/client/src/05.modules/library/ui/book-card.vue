<script setup lang="ts">
import type { Book } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitImage } from '~/02.kit/atoms/kit-image/ui'
import { KitSkeleton } from '~/02.kit/atoms/kit-skeleton/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { BookEntity } from '~/03.domain/book/entity'
import { useNetworkStore } from '~/03.domain/network'
import { useAuthStore } from '~/03.domain/session'
import { useBookCardFonts } from '../composables/use-book-card-fonts'
import { useCardCover } from '../composables/use-card-cover'

interface Props {
  book: Book
  showProgress?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  showProgress: true,
})
const emit = defineEmits<{
  (e: 'edit'): void
  (e: 'click'): void
}>()

const cover = useCardCover(() => props.book)
const authStore = useAuthStore()
const networkStore = useNetworkStore()
const toast = useToast()
const { t } = useI18n()
const isTextLoading = useBookCardFonts(() => props.book)
const title = computed(() => props.book.title || t('library.untitled'))

const progressPercent = computed(() => {
  const entity = new BookEntity(props.book)

  return entity.getProgressPercent()
})

function handleEditClick() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  emit('edit')
}
</script>

<template>
  <div class="book-card">
    <button
      type="button"
      class="open-book"
      :aria-label="title"
      :disabled="!!book.processStatus && book.processStatus !== 'ready'"
      @click="emit('click')"
    />
    <div class="cover-wrapper">
      <KitImage
        :src="cover"
        :alt="t('library.cover')"
        fallback-icon="mdi:book-open-blank-variant"
      />

      <!-- Оверлей статуса обработки -->
      <div v-if="book.processStatus === 'processing'" class="processing-overlay">
        <Icon icon="mdi:loading" class="spin-icon" />
        <span class="overlay-text">{{ t('library.uploadingWait') }}</span>
      </div>

      <div v-else-if="book.processStatus === 'error'" class="processing-overlay error">
        <Icon icon="mdi:alert-circle-outline" class="error-icon" />
        <span class="overlay-text error-text" :title="book.processError || t('library.updateError')">
          {{ book.processError || t('library.updateError') }}
        </span>
      </div>

      <span class="lang-badge">{{ book.language.toUpperCase() }}</span>

      <span v-if="book.seriesNumber" class="series-number-badge">
        #{{ book.seriesNumber }}
      </span>
    </div>

    <div class="book-info" :aria-busy="isTextLoading || undefined">
      <div class="info-header">
        <KitSkeleton
          v-if="isTextLoading"
          class="title-skeleton"
          width="65%"
          height="1.3em"
          aria-hidden="true"
        />
        <h2 v-else class="title" :title="title">
          {{ title }}
        </h2>

        <div v-if="authStore.user" class="header-actions">
          <KitTooltip :text="book.userId === authStore.user.id ? t('library.edit') : t('library.removeFromLibrary')" placement="top-end">
            <button
              class="edit-btn"
              :aria-label="book.userId === authStore.user.id ? t('library.edit') : t('library.removeFromLibrary')"
              @click.stop="handleEditClick"
            >
              <Icon :icon="book.userId === authStore.user.id ? 'mdi:dots-vertical' : 'mdi:close'" />
            </button>
          </KitTooltip>
        </div>
      </div>

      <KitSkeleton
        v-if="book.author && isTextLoading"
        class="author"
        width="38%"
        height="1.2em"
        aria-hidden="true"
      />
      <p v-else-if="book.author" class="author">
        {{ book.author }}
      </p>

      <div v-if="book.type === 'manga' && !book.totalPages" class="progress">
        {{ t('manga.draft') }}
      </div>
      <div v-else-if="showProgress" class="progress">
        <span>{{ t('library.pageProgress', { current: book.currentPage || 1, total: book.totalPages || 0 }) }}</span>
        <div class="progress-bar">
          <div class="progress-fill" :style="{ width: `${progressPercent}%` }" />
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.book-card {
  position: relative;
  isolation: isolate;

  .open-book {
    position: absolute;
    inset: 0;
    z-index: 4;
    background: transparent;
    border: 0;
    cursor: pointer;

    &:disabled {
      cursor: default;
    }
  }
  background-color: var(--bg-secondary-color);
  border: 1px solid var(--border-secondary-color);
  border-radius: 12px;
  overflow: hidden;
  cursor: pointer;
  transition:
    transform 0.2s,
    box-shadow 0.2s,
    border-color 0.2s;
  display: flex;
  flex-direction: column;

  &:hover,
  &:focus-within {
    box-shadow: 0 12px 24px rgba(0, 0, 0, 0.1);
    border-color: var(--fg-accent-color);

    .edit-btn {
      opacity: 1 !important;
    }
  }

  &:has(.open-book:focus-visible) {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: 2px;
  }

  .cover-wrapper {
    isolation: isolate;
    position: relative;
    width: 100%;
    aspect-ratio: 2 / 3;
    border-bottom: 1px solid var(--border-secondary-color);
    overflow: hidden;
    border-radius: 12px;

    .lang-badge {
      position: absolute;
      top: 8px;
      left: 8px;
      background: var(--bg-overlay-secondary-color);
      color: var(--fg-inverted-color);
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 0.75rem;
      font-weight: 600;
      backdrop-filter: blur(4px);
      z-index: 10;
    }

    .series-number-badge {
      position: absolute;
      bottom: 8px;
      right: 12px;
      font-family: 'Maple Mono CN', monospace;
      font-size: 2.4rem;
      font-weight: 700;
      font-style: italic;
      line-height: 1;
      color: rgba(255, 255, 255, 0.5);
      text-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
      z-index: 5;
      pointer-events: none;
      user-select: none;
    }

    .processing-overlay {
      position: absolute;
      inset: 0;
      background-color: rgba(var(--bg-primary-color-rgb, 0, 0, 0), 0.75);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      z-index: 20;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      color: var(--fg-primary-color);
      text-align: center;
      padding: 16px;
      gap: 12px;

      .spin-icon {
        font-size: 2.5rem;
        color: var(--fg-accent-color);
        animation: spin 1s linear infinite;
      }

      .error-icon {
        font-size: 2.5rem;
        color: var(--fg-error-color);
      }

      .overlay-text {
        font-size: 0.9rem;
        font-weight: 500;
        line-height: 1.4;
      }

      .error-text {
        color: var(--fg-error-color);
        display: -webkit-box;
        -webkit-line-clamp: 3;
        line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      &.error {
        background-color: rgba(var(--bg-error-color-rgb, 248, 81, 73), 0.15);
      }
    }

    :deep(.kit-image) {
      img {
        object-fit: fill;
        transform: scale(1.01);
      }
    }
  }

  .book-info {
    min-width: 0;
    overflow-wrap: anywhere;
    padding: 16px;
    flex-grow: 1;
    display: flex;
    flex-direction: column;

    .info-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;

      .title,
      .title-skeleton {
        margin: 0 0 6px 0;
        font-size: 1.1rem;
      }

      .title {
        font-weight: 600;
        line-height: 1.3;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        color: var(--fg-primary-color);
        flex-grow: 1;
      }

      .header-actions {
        position: relative;
        z-index: 5;
        flex-shrink: 0;
        margin: -4px -8px 0 0;
      }

      .edit-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        background: transparent;
        border: none;
        color: var(--fg-secondary-color);
        padding: 4px;
        font-size: 1.25rem;
        cursor: pointer;
        border-radius: 6px;
        transition:
          background-color 0.2s,
          color 0.2s,
          opacity 0.2s;

        opacity: 0;

        @media (hover: none) {
          opacity: 1;
        }

        &:hover,
        &:focus-visible {
          background-color: var(--bg-hover-color);
          color: var(--fg-primary-color);
          opacity: 1 !important;
          outline: 2px solid var(--fg-accent-color);
        }
      }
    }

    .author {
      margin: 0 0 16px 0;
      font-size: 0.9rem;
      color: var(--fg-secondary-color);
    }

    .progress {
      margin-top: auto;
      font-size: 0.85rem;
      color: var(--fg-muted-color);

      .progress-bar {
        margin-top: 6px;
        height: 4px;
        background-color: var(--bg-tertiary-color);
        border-radius: 2px;
        overflow: hidden;

        .progress-fill {
          height: 100%;
          background-color: var(--fg-accent-color);
          border-radius: 2px;
          transition: width 0.3s ease;
        }
      }
    }
  }

  @include media-down(sm) {
    flex-direction: row;
    padding: 12px;
    align-items: center;

    .cover-wrapper {
      width: auto;
      height: 120px;
      flex-shrink: 0;
      border-bottom: none;
      border-radius: 6px;

      .lang-badge {
        top: 4px;
        left: 4px;
        padding: 2px 4px;
        font-size: 0.65rem;
      }

      .series-number-badge {
        bottom: 4px;
        right: 6px;
        font-size: 1.5rem;
      }

      .processing-overlay {
        .spin-icon,
        .error-icon {
          font-size: 1.5rem;
        }
        .overlay-text {
          display: none; // Скрываем текст лоадера на мобилках из-за нехватки места
        }
      }
    }

    .book-info {
      padding: 0 0 0 16px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-self: stretch;

      .info-header {
        .title,
        .title-skeleton {
          font-size: 1rem;
          margin-bottom: 4px;
        }

        .edit-btn {
          opacity: 1;
        }
      }

      .author {
        margin-bottom: 8px;
        font-size: 0.85rem;
      }

      .progress {
        font-size: 0.8rem;
      }
    }
  }
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
