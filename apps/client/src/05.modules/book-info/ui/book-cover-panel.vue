<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useToast } from '~/01.shared/composables/use-toast'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitImage } from '~/02.kit/atoms/kit-image/ui'
import { KitTooltip } from '~/02.kit/molecules/kit-tooltip/ui'
import { useLibraryStore } from '~/05.modules/library'

const emit = defineEmits<{
  (e: 'openSync'): void
  (e: 'openAppendChapter'): void
}>()

const libraryStore = useLibraryStore()
const authStore = useAuthStore()
const networkStore = useNetworkStore()
const toast = useToast()
const router = useRouter()
const { t } = useI18n()

const coverInputRef = ref<HTMLInputElement | null>(null)

const coverSrc = computed(() => libraryStore.currentBookInfo?.localCoverUrl || libraryStore.currentBookInfo?.coverUrl)
const canEditCover = computed(() => !!authStore.user && libraryStore.currentBookInfo?.userId === authStore.user.id)
const isDraft = computed(() => libraryStore.currentBookInfo?.type === 'manga' && libraryStore.currentBookInfo.totalPages === 0)
const guest = computed(() => !authStore.user && !authStore.isSingleMode)

function handleOpenSync() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  emit('openSync')
}
function handleOpenAppendChapter() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  emit('openAppendChapter')
}
function triggerCoverInput() {
  if (!canEditCover.value)
    return

  coverInputRef.value?.click()
}
function onCoverChange(e: Event) {
  const target = e.target as HTMLInputElement

  if (canEditCover.value && target.files && target.files.length > 0 && libraryStore.currentBookInfo)
    libraryStore.updateBookCover(libraryStore.currentBookInfo.id, target.files[0])
}
async function startReading() {
  if (guest.value && libraryStore.currentBookInfo) {
    router.push({ path: AppRoutePaths.SignIn, query: { bookId: libraryStore.currentBookInfo.id } })

    return
  }

  if (libraryStore.currentBookInfo) {
    if (libraryStore.currentBookInfo.currentPage === null)
      await libraryStore.startReadingPublicBook(libraryStore.currentBookInfo.id)

    router.replace({
      path: AppRoutePaths.Reader,
      query: {
        bookId: libraryStore.currentBookInfo.id,
        page: libraryStore.currentBookInfo.currentPage || 1,
      },
    })
  }
}
</script>

<template>
  <div class="cover-col">
    <div class="cover-stage">
      <KitImage
        v-if="coverSrc"
        class="cover-glow"
        :src="coverSrc"
        aria-hidden="true"
      />
      <div
        class="cover-wrapper group"
        :class="{ 'is-editable': canEditCover }"
        :role="canEditCover ? 'button' : undefined"
        :aria-label="canEditCover ? t('bookInfo.changeCover') : undefined"
        :tabindex="canEditCover ? 0 : undefined"
        @keydown.enter.prevent="triggerCoverInput"
        @keydown.space.prevent="triggerCoverInput"
        @click="triggerCoverInput"
      >
        <KitImage
          :src="coverSrc"
          fallback-icon="mdi:book-open-blank-variant"
        />

        <div v-if="canEditCover" class="cover-overlay">
          <Icon icon="mdi:image-edit" /> {{ t('bookInfo.changeCover') }}
        </div>
        <input
          v-if="canEditCover"
          ref="coverInputRef"
          type="file"
          accept="image/*"
          hidden
          @click.stop
          @change="onCoverChange"
        >
      </div>
    </div>

    <div v-if="isDraft" class="action-buttons">
      <KitBtn
        v-if="canEditCover"
        color="primary"
        icon="mdi:image-plus"
        class="full-width"
        @click="handleOpenAppendChapter"
      >
        {{ t('manga.addFirstChapter') }}
      </KitBtn>
    </div>
    <div v-else class="action-buttons">
      <KitBtn
        color="primary"
        icon="mdi:book-open-page-variant-outline"
        class="primary-action-btn full-width"
        @click="startReading"
      >
        {{ guest ? t('bookInfo.loginAndRead') : (libraryStore.currentBookInfo?.currentPage || 1) > 1 ? t('bookInfo.continueReading') : t('bookInfo.startReading') }}
      </KitBtn>

      <!-- Desktop secondary buttons -->
      <div class="desktop-secondary-actions">
        <KitBtn
          variant="tonal"
          color="secondary"
          class="full-width"
          icon="mdi:cloud-download-outline"
          @click="handleOpenSync"
        >
          {{ t('bookInfo.cacheAnalysis') }}
        </KitBtn>

        <KitBtn
          v-if="canEditCover && libraryStore.currentBookInfo?.type === 'manga'"
          variant="tonal"
          color="accent"
          class="full-width"
          icon="mdi:image-plus"
          @click="handleOpenAppendChapter"
        >
          {{ t('bookInfo.addPages') }}
        </KitBtn>
      </div>

      <!-- Mobile compact icon buttons -->
      <div class="mobile-secondary-actions">
        <KitTooltip :text="t('bookInfo.cacheAnalysis')" placement="top">
          <KitBtn
            variant="tonal"
            color="secondary"
            icon="mdi:cloud-download-outline"
            :title="t('bookInfo.cacheAnalysis')"
            :aria-label="t('bookInfo.cacheAnalysis')"
            @click="handleOpenSync"
          />
        </KitTooltip>

        <KitTooltip
          v-if="canEditCover && libraryStore.currentBookInfo?.type === 'manga'"
          :text="t('bookInfo.addPages')"
          placement="top"
        >
          <KitBtn
            variant="tonal"
            color="accent"
            icon="mdi:image-plus"
            :title="t('bookInfo.addPages')"
            :aria-label="t('bookInfo.addPages')"
            @click="handleOpenAppendChapter"
          />
        </KitTooltip>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.cover-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cover-stage {
  position: relative;
  margin-bottom: 24px;

  @include media-down(md) {
    margin-bottom: 16px;
  }
}

.cover-stage .cover-glow {
  display: none;

  @include media-down(md) {
    display: block;
    position: absolute;
    inset: 0;
    pointer-events: none;
    mask-image:
      linear-gradient(to right, transparent, black 25% 75%, transparent),
      linear-gradient(to bottom, transparent, black 30% 70%, transparent);
    mask-composite: intersect;
    opacity: 0.6;

    :deep(.real-image) {
      filter: blur(26px) saturate(1.35);
      transform: scale(1.2);
    }

    &:not(:has(.is-loaded)) {
      visibility: hidden;
    }
  }
}

.cover-wrapper {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.15);

  @include media-down(md) {
    margin-inline: auto;
    width: min(64%, 25dvh, 220px);
  }

  :deep(.fallback-icon) {
    font-size: 6rem;
  }

  .cover-overlay {
    position: absolute;
    inset: 0;
    background-color: rgba(0, 0, 0, 0.6);
    color: white;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.1rem;
    font-weight: 500;
    opacity: 0;
    transition: opacity 0.2s;
    border-radius: 12px;
    z-index: 10;
  }

  :deep(.kit-image) {
    img {
      object-fit: fill;
      transform: scale(1.01);
    }
  }

  &.is-editable {
    cursor: pointer;

    &:hover {
      :deep(.real-image) {
      }
      .cover-overlay {
        opacity: 1;
      }
    }
  }
}
.action-buttons {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  width: 100%;

  .full-width {
    width: 100%;
    justify-content: center;
  }

  .desktop-secondary-actions {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
    align-items: center;
  }

  .mobile-secondary-actions {
    display: none;
  }

  @include media-down(md) {
    flex-direction: row;
    align-items: center;
    gap: 8px;

    .primary-action-btn {
      flex: 1;
      width: auto;
      min-width: 0;
    }

    .desktop-secondary-actions {
      display: none;
    }

    .mobile-secondary-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
  }
}
</style>
