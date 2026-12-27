<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { v4 as uuidv4 } from 'uuid'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useBookStore } from '~/03.domain/book'
import { useNetworkStore } from '~/03.domain/network'
import { useBookManagementStore } from '~/04.features/manage-book'

const visible = defineModel<boolean>('visible', { required: true })

const store = useBookStore()
const management = useBookManagementStore()
const toast = useToast()
const networkStore = useNetworkStore()
const { t } = useI18n()

const isUploading = ref(false)
const chapterTitle = ref('')
let requestId = uuidv4()
const selectedFiles = ref<File[]>([])

const canSubmit = computed(() => selectedFiles.value.length > 0)

function onFilesChange(e: Event) {
  const target = e.target as HTMLInputElement

  requestId = uuidv4()

  if (target.files && target.files.length > 0)
    selectedFiles.value = Array.from(target.files).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}
async function submit() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  if (!canSubmit.value || !store.currentBookInfo)
    return

  isUploading.value = true

  try {
    await management.uploadMangaChapter(
      store.currentBookInfo.id,
      chapterTitle.value,
      selectedFiles.value,
      requestId,
    )
    toast.success(t('manga.added', { count: selectedFiles.value.length }))

    visible.value = false
    chapterTitle.value = ''
    selectedFiles.value = []
  }
  catch (e) {
    toast.error(e instanceof Error ? e.message : t('manga.chapterError'))
  }
  finally {
    isUploading.value = false
  }
}
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="t('bookInfo.addPages')"
    icon="mdi:image-plus"
    :max-width="500"
    :persistent="isUploading"
  >
    <div v-if="isUploading" class="uploading-state">
      <Icon icon="mdi:cloud-upload-outline" class="spin-icon pulse" />
      <h3>{{ t('library.downloadingBook') }}</h3>
      <p>{{ t('bookStats.takesFewSeconds') }}</p>
    </div>

    <div v-else class="form-content">
      <div class="form-group">
        <label>{{ t('library.chapterTitlePlaceholder') }}</label>
        <KitInput v-model="chapterTitle" :placeholder="t('library.chapterTitlePlaceholder')" />
        <span class="hint">{{ t('bookInfo.chapterTitleHint') }}</span>
      </div>

      <div class="form-group">
        <label>{{ t('bookInfo.pagesImages') }}</label>
        <input
          id="append-files-input"
          type="file"
          multiple
          accept="image/jpeg, image/png, image/webp, image/avif"
          class="hidden-file-input"
          @change="onFilesChange"
        >

        <label for="append-files-input" class="file-drop-area" :class="{ 'has-files': selectedFiles.length > 0 }">
          <Icon :icon="selectedFiles.length > 0 ? 'mdi:check-circle' : 'mdi:image-multiple-outline'" />
          <span>{{ selectedFiles.length > 0 ? t('library.selectedCount', { count: selectedFiles.length }) : t('library.clickToSelect') }}</span>
        </label>
      </div>
    </div>

    <template v-if="!isUploading" #footer>
      <KitBtn variant="tonal" @click="visible = false">
        {{ t('dictionary.cancel') }}
      </KitBtn>
      <KitBtn color="primary" :disabled="!canSubmit" @click="submit">
        {{ t('library.addBook') }}
      </KitBtn>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.form-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
  margin-top: 12px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;

  label {
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--fg-secondary-color);
  }

  .hint {
    font-size: 0.75rem;
    color: var(--fg-muted-color);
  }
}

.hidden-file-input {
  display: none;
}

.file-drop-area {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  border: 1px dashed var(--fg-secondary-color);
  border-radius: 8px;
  cursor: pointer;
  background: var(--bg-tertiary-color);
  color: var(--fg-secondary-color);
  transition: all 0.2s;
  font-size: 0.95rem;

  svg {
    font-size: 1.6rem;
  }

  &:hover {
    border-color: var(--fg-accent-color);
    color: var(--fg-accent-color);
  }

  &.has-files {
    background: rgba(var(--bg-success-color-rgb, 86, 211, 100), 0.1);
    border-color: var(--fg-success-color);
    color: var(--fg-success-color);
    border-style: solid;
  }
}

.uploading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 32px 16px;

  .spin-icon {
    font-size: 4rem;
    color: var(--fg-accent-color);
    margin-bottom: 16px;

    &.pulse {
      animation: pulse-op 1.5s infinite;
    }
  }
  h3 {
    margin: 0 0 8px;
    color: var(--fg-primary-color);
  }
  p {
    margin: 0;
    color: var(--fg-secondary-color);
  }
}

@keyframes pulse-op {
  0% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.1);
    opacity: 0.7;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}
</style>
