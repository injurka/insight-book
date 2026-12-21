<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { v4 as uuidv4 } from 'uuid'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '~/01.shared/composables/use-toast'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { KitProgress } from '~/02.kit'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'
import { KitSelect } from '~/02.kit/molecules/kit-select/ui'
import { KitTabs } from '~/02.kit/molecules/kit-tabs/ui'
import { KitDialog } from '~/02.kit/organisms/kit-dialog/ui'
import { useLibraryStore } from '../../store/library.store'

const visible = defineModel<boolean>('visible', { required: true })

const store = useLibraryStore()
const toast = useToast()
const networkStore = useNetworkStore()
const { t } = useI18n()
const authStore = useAuthStore()
const archiveInputRef = useTemplateRef<HTMLInputElement>('archiveInputRef')

// Android's picker can report books without a known extension as generic binary files.
const archiveExtensions = '.epub,.fb2,.docx,.txt,.md,.markdown,.srt,.vtt,.ass,.ssa,.html,.htm,.pdf,.mobi,.azw,.azw3,.prc,.cbz,.cbr,.zip,.rar'
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif']
const dropTarget = ref<'book' | number>()
const archiveAccept = /android/i.test(navigator.userAgent)
  ? undefined
  : archiveExtensions
const activeTab = ref<'file' | 'images'>('file')
const isUploading = ref(false)
const archiveName = ref('')
const elapsed = ref(0)
const idle = ref(0)
let lastProgress = 0
const pages = ref<{ saved: number, total: number }>()
const sent = ref(0)
const total = ref(0)
const uploadProgressText = ref('')
const uploadId = ref(uuidv4())
const createdBookId = ref<number>()
const nextChapter = ref(0)
const customManga = ref({
  title: '',
  author: '',
  language: 'ja',
  chapters: [
    { id: Date.now(), title: `${t('library.chapter')} 1`, files: [] as File[] },
  ],
})

const pagePercent = computed(() => pages.value?.total ? Math.floor(100 * pages.value.saved / pages.value.total) : 0)
const percent = computed(() => total.value ? Math.min(100, Math.floor(sent.value * 100 / total.value)) : 0)
const tabItems = computed(() => [
  { id: 'file', label: t('library.readyFile') },
  { id: 'images', label: t('library.buildFromImages') },
])
const langOptions = computed(() => [
  { label: t('library.langJa'), value: 'ja' },
  { label: t('library.langZh'), value: 'zh' },
  { label: t('library.langEn'), value: 'en' },
  { label: t('library.langRu'), value: 'ru' },
])
const canSubmitManga = computed(() => {
  return customManga.value.title.trim().length > 0
    && customManga.value.chapters.some(c => c.files.length > 0)
})

watch(archiveName, (name, _, onCleanup) => {
  if (!name)
    return

  const started = Date.now()
  lastProgress = started
  elapsed.value = 0
  idle.value = 0
  const timer = setInterval(() => {
    elapsed.value = Math.floor((Date.now() - started) / 1000)
    idle.value = Math.floor((Date.now() - lastProgress) / 1000)
  }, 1000)
  onCleanup(() => clearInterval(timer))
}, { flush: 'sync' })

function triggerArchiveUpload() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  archiveInputRef.value?.click()
}
function onDragOver(event: DragEvent, target: 'book' | number) {
  if (!event.dataTransfer?.types.includes('Files'))
    return

  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dropTarget.value = target
}
function onDragLeave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)))
    dropTarget.value = undefined
}
function onDrop(event: DragEvent, idx?: number) {
  dropTarget.value = undefined
  const files = Array.from(event.dataTransfer?.files ?? [])

  if (!files.length || isUploading.value)
    return

  if (idx !== undefined) {
    if (idx < nextChapter.value)
      return

    if (files.some(file => !imageTypes.includes(file.type)))
      return toast.error(t('library.dropImagesError'))

    customManga.value.chapters[idx].files = files

    return
  }

  const file = files[0]

  if (files.length !== 1 || !archiveExtensions.split(',').some(ext => file.name.toLowerCase().endsWith(ext)))
    return toast.error(t('library.dropBookError'))

  void uploadArchive(file)
}
function onArchiveSelected(e: Event) {
  const target = e.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''

  if (file)
    void uploadArchive(file)
}
async function uploadArchive(file: File) {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  isUploading.value = true
  pages.value = undefined
  archiveName.value = file.name
  sent.value = 0
  total.value = file.size

  try {
    const book = await store.uploadBook(file, (progress) => {
      pages.value = progress.pages

      if (progress.loaded > sent.value) {
        lastProgress = Date.now()
        idle.value = 0
      }

      sent.value = progress.loaded
      total.value = progress.total || file.size
    })
    void authStore.checkAuth().catch(error => console.warn('Could not refresh account after book upload', error))
    toast.success(t('library.uploadSuccess'))
    visible.value = false

    if (book?.id && book.type !== 'manga')
      store.analyzeVocabulary(book.id).catch(e => console.error('Auto vocab analysis failed', e))
  }
  catch (err) {
    toast.error(err instanceof Error ? err.message : t('library.uploadError'))
  }
  finally {
    archiveName.value = ''
    pages.value = undefined
    isUploading.value = false
  }
}
function addChapter() {
  customManga.value.chapters.push({
    id: Date.now(),
    title: `${t('library.chapter')} ${customManga.value.chapters.length + 1}`,
    files: [],
  })
}
function removeChapter(idx: number) {
  customManga.value.chapters.splice(idx, 1)
}
function handleChapterFiles(idx: number, e: Event) {
  const target = e.target as HTMLInputElement

  if (target.files && target.files.length > 0)
    customManga.value.chapters[idx].files = Array.from(target.files)
}
async function submitCustomManga() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  if (!canSubmitManga.value)
    return

  isUploading.value = true

  try {
    uploadProgressText.value = t('library.creatingBook')

    if (!createdBookId.value) {
      const book = await store.createCustomManga(
        customManga.value.title,
        customManga.value.author,
        customManga.value.language,
        uploadId.value,
      )
      createdBookId.value = book.id
    }

    const totalChapters = customManga.value.chapters.length

    for (let i = nextChapter.value; i < totalChapters; i++) {
      const chapter = customManga.value.chapters[i]

      if (chapter.files.length === 0)
        continue

      uploadProgressText.value = t('library.uploadingChapter', { current: i + 1, total: totalChapters, pages: chapter.files.length })
      await store.uploadMangaChapter(
        createdBookId.value,
        chapter.title,
        chapter.files,
        `${uploadId.value}:${i}`,
      )
      nextChapter.value = i + 1
    }

    void authStore.checkAuth().catch(error => console.warn('Could not refresh account after book upload', error))

    toast.success(t('library.uploadSuccess'))
    uploadId.value = uuidv4()
    createdBookId.value = undefined
    nextChapter.value = 0
    visible.value = false
    customManga.value = {
      title: '',
      author: '',
      language: 'ja',
      chapters: [{ id: Date.now(), title: `${t('library.chapter')} 1`, files: [] }],
    }
  }
  catch (err) {
    toast.error(err instanceof Error ? err.message : t('manga.chapterError'))
  }
  finally {
    isUploading.value = false
  }
}
</script>

<template>
  <KitDialog
    v-model:visible="visible"
    :title="t('library.addBookTitle')"
    :minimizable="false"
    :max-width="600"
    :persistent="isUploading && !pages"
    :closable="!isUploading || !!pages"
    icon="mdi:book-plus-outline"
  >
    <div v-if="isUploading" class="uploading-state">
      <Icon icon="mdi:cloud-upload-outline" class="spin-icon pulse" />
      <template v-if="archiveName">
        <h3 role="status">
          <template v-if="pages">
            {{ t(!pages.total ? 'library.preparingPages' : pages.saved === pages.total ? 'library.finishingImport' : 'library.savingPages') }}
          </template>
          <template v-else>
            {{ t(percent === 100 ? 'library.processingArchive' : 'library.sendingArchive') }}
          </template>
        </h3>
        <p class="archive-name">
          {{ archiveName }}
        </p>
        <template v-if="pages">
          <template v-if="pages.total">
            <KitProgress :value="pagePercent" :label="t('library.savingPages')" />
            <p><strong>{{ pagePercent }}%</strong> · {{ t('library.savedPages', pages) }}</p>
          </template>
        </template>
        <template v-else>
          <KitProgress :value="percent" :label="t('library.sendingArchive')" />
          <p><strong>{{ percent }}%</strong> · {{ (sent / 1_048_576).toFixed(1) }} / {{ (total / 1_048_576).toFixed(1) }} {{ t('library.uploadUnit') }}</p>
        </template>
        <p v-if="pages">
          {{ t('library.importBackground') }}
        </p>
        <p>{{ t('library.uploadElapsed', { seconds: elapsed }) }}</p>
        <p v-if="percent < 100 && idle >= 15" role="status">
          {{ t('library.uploadIdle', { seconds: idle }) }}
        </p>
      </template>
      <template v-else>
        <h3>{{ t('library.uploadingWait') }}</h3>
        <p>{{ uploadProgressText }}</p>
      </template>
    </div>

    <div v-else class="upload-modal-content">
      <KitTabs v-model="activeTab" :items="tabItems" :cache="false">
        <template #file>
          <div
            class="tab-pane archive-pane"
            :class="{ 'drag-active': dropTarget === 'book' }"
            @dragover="onDragOver($event, 'book')"
            @dragleave="onDragLeave"
            @drop.prevent="onDrop($event)"
          >
            <Icon icon="mdi:file-document-multiple-outline" class="pane-icon" />
            <h4>EPUB, FB2, DOCX, TXT, MD, PDF, MOBI, SRT, HTML, CBZ, CBR, ZIP</h4>
            <p>{{ t('library.uploadReadyBook') }}</p>
            <KitBtn
              size="lg"
              color="primary"
              icon="mdi:upload"
              @click="triggerArchiveUpload"
            >
              {{ t('library.selectFile') }}
            </KitBtn>
            <input
              ref="archiveInputRef"
              type="file"
              :accept="archiveAccept"
              hidden
              @change="onArchiveSelected"
            >
          </div>
        </template>

        <template #images>
          <div class="tab-pane images-pane">
            <div class="form-row">
              <div class="form-group flex-2">
                <label>{{ t('library.mangaTitle') }}</label>
                <KitInput v-model="customManga.title" :disabled="!!createdBookId" :placeholder="t('library.mangaTitlePlaceholder')" />
              </div>
            </div>

            <div class="form-row">
              <div class="form-group flex-1">
                <label>{{ t('library.authorOptional') }}</label>
                <KitInput v-model="customManga.author" :disabled="!!createdBookId" :placeholder="t('library.authorName')" />
              </div>
              <div class="form-group flex-1">
                <label>{{ t('library.originalLanguage') }}</label>
                <KitSelect v-model="customManga.language" :disabled="!!createdBookId" :options="langOptions" />
              </div>
            </div>

            <div class="chapters-section">
              <div class="chapters-header">
                <label>{{ t('library.chaptersAndPages') }}</label>
                <KitBtn
                  size="xs"
                  variant="text"
                  color="primary"
                  icon="mdi:plus"
                  @click="addChapter"
                >
                  {{ t('library.addChapter') }}
                </KitBtn>
              </div>

              <div class="chapters-list">
                <div
                  v-for="(chapter, idx) in customManga.chapters"
                  :key="chapter.id"
                  class="chapter-card"
                  :inert="idx < nextChapter"
                >
                  <div class="chapter-header">
                    <KitInput v-model="chapter.title" :placeholder="t('library.chapterTitlePlaceholder')" class="chapter-input" />
                    <KitBtn
                      v-if="!createdBookId && customManga.chapters.length > 1"
                      size="sm"
                      variant="text"
                      color="error"
                      icon="mdi:delete-outline"
                      @click="removeChapter(idx)"
                    />
                  </div>

                  <div class="chapter-files">
                    <input
                      :id="`file-${chapter.id}`"
                      type="file"
                      multiple
                      :accept="imageTypes.join(',')"
                      class="hidden-file-input"
                      @change="handleChapterFiles(idx, $event)"
                    >

                    <label
                      :for="`file-${chapter.id}`"
                      class="file-drop-area"
                      :class="{ 'has-files': chapter.files.length > 0, 'drag-active': dropTarget === idx }"
                      @dragover="onDragOver($event, idx)"
                      @dragleave="onDragLeave"
                      @drop.prevent="onDrop($event, idx)"
                    >
                      <Icon :icon="chapter.files.length > 0 ? 'mdi:check-circle' : 'mdi:image-multiple-outline'" />
                      <span>{{ chapter.files.length > 0 ? t('library.selectedCount', { count: chapter.files.length }) : t('library.dropImages') }}</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </KitTabs>
    </div>

    <template v-if="!isUploading && activeTab === 'images'" #footer>
      <KitBtn variant="tonal" @click="visible = false">
        {{ t('dictionary.cancel') }}
      </KitBtn>
      <KitBtn color="primary" :disabled="!canSubmitManga" @click="submitCustomManga">
        {{ createdBookId ? t('manga.resume', { chapter: nextChapter + 1 }) : t('library.saveAndUpload') }}
      </KitBtn>
    </template>
  </KitDialog>
</template>

<style lang="scss" scoped>
.upload-modal-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
  margin-top: 16px;
}

.drag-active {
  outline: 2px dashed var(--fg-accent-color);
  outline-offset: -2px;
  border-radius: 12px;
}

.archive-pane {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 32px 16px;
  gap: 12px;

  .pane-icon {
    font-size: 4rem;
    color: var(--fg-accent-color);
    opacity: 0.8;
  }

  h4 {
    margin: 0;
    font-size: 1.2rem;
  }
  p {
    margin: 0;
    color: var(--fg-secondary-color);
    font-size: 0.95rem;
  }
}

.images-pane {
  display: flex;
  flex-direction: column;
  gap: 16px;

  .form-row {
    display: flex;
    gap: 12px;

    @include media-down(sm) {
      flex-direction: column;
    }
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
    &.flex-1 {
      flex: 1;
    }
    &.flex-2 {
      flex: 2;
    }
  }

  .chapters-section {
    margin-top: 8px;
    border-top: 1px dashed var(--border-secondary-color);
    padding-top: 16px;
  }

  .chapters-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
    label {
      font-weight: 600;
      color: var(--fg-primary-color);
    }
  }

  .chapters-list {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-height: 40vh;
    overflow-y: auto;
    padding-right: 4px;

    &::-webkit-scrollbar {
      width: 4px;
    }
    &::-webkit-scrollbar-thumb {
      background-color: var(--border-secondary-color);
      border-radius: 4px;
    }
  }

  .chapter-card {
    background: var(--bg-secondary-color);
    border: 1px solid var(--border-primary-color);
    border-radius: 8px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .chapter-header {
    display: flex;
    align-items: center;
    gap: 8px;
    .chapter-input {
      flex-grow: 1;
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
    padding: 16px;
    border: 1px dashed var(--fg-secondary-color);
    border-radius: 8px;
    cursor: pointer;
    background: var(--bg-tertiary-color);
    color: var(--fg-secondary-color);
    transition: all 0.2s;
    font-size: 0.9rem;

    svg {
      font-size: 1.4rem;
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
}

.uploading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 48px 16px;

  strong {
    color: var(--fg-primary-color);
    font-size: 1.4rem;
  }
  .archive-name {
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  .kit-progress {
    margin: 12px 0;
  }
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
