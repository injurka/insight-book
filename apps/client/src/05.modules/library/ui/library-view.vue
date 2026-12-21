<script setup lang="ts">
import type { Book } from '~/01.shared/types/models'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useToast } from '~/01.shared/composables/use-toast'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { BOOK_TAGS } from '~/01.shared/constants/tags'
import { useAuthStore } from '~/01.shared/store/auth.store'
import { useNetworkStore } from '~/01.shared/store/network.store'
import { useGlobalSettingsStore } from '~/01.shared/store/settings.store'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitHoverRevealBg } from '~/02.kit/atoms/kit-hover-reveal-bg/ui'
import { KitPrompt } from '~/02.kit/organisms/kit-prompt/ui'
import { PluginSlot } from '~/04.features/plugin-slot'
import { useLibraryDisplay } from '../composables/use-library-display'
import { useLibraryStore } from '../store/library.store'
import LibraryHeader from './library-header.vue'
// Подкомпоненты
import LibraryPersonalGroups from './partials/library-personal-groups.vue'
import LibraryPublicCatalog from './partials/library-public-catalog.vue'
import LibrarySidebar from './partials/library-sidebar.vue'
import LibrarySkeletonGrid from './partials/library-skeleton-grid.vue'

const store = useLibraryStore()
const authStore = useAuthStore()
const networkStore = useNetworkStore()
const settingsStore = useGlobalSettingsStore()
const router = useRouter()
const toast = useToast()
const { t } = useI18n()
const {
  searchQuery,
  publicTagFilter,
  selectedLang,
  currentView,
  activeFolder,
  langOptions,
  displayGroups,
} = useLibraryDisplay()

// Модалки
const EditBookModal = lazyComponent(() => import('./modal/edit-book-modal.vue'))
const UploadBookModal = lazyComponent(() => import('./modal/upload-book-modal.vue'))
const editModalOpen = ref(false)
const saving = ref(false)
const selectedBookToEdit = ref<Book | null>(null)
const isDeletePromptOpen = ref(false)
const deleteTarget = ref<{ id: number, hide: boolean } | null>(null)
const isMobileMenuOpen = ref(false)
const isUploadModalOpen = ref(false)
// --- Поллинг статуса обработки книг ---
let searchTimer: ReturnType<typeof setTimeout> | undefined
const searching = ref(false)
let initialAuthResolved = false

const tagOptions = computed(() => {
  const opts = [{ label: t('library.allTags'), value: 'all' }]

  for (const [key, val] of Object.entries(BOOK_TAGS))
    opts.push({ label: val[settingsStore.appLanguage as keyof typeof val] || val.en, value: key })

  return opts
})
const isAuthBootstrapLoading = computed(() => {
  return authStore.isAuthRefreshing && !authStore.user && !authStore.isSingleMode
})
const isInitialLoading = computed(() => {
  return (isAuthBootstrapLoading.value || !store.isInitialized || store.isLoading)
    && (!store.books.length && !store.publicBooks.length)
})
const menuItems = computed(() => {
  const items = []

  if (authStore.user || authStore.isSingleMode) {
    items.push({ id: 'reading-now', label: t('library.menuReadingNow'), icon: 'mdi:book-open-page-variant-outline' })
    items.push({ id: 'books', label: t('library.menuBooks'), icon: 'mdi:book-open-blank-variant' })
    items.push({ id: 'favorites', label: t('library.menuFavorites'), icon: 'mdi:star-outline' })
    items.push({ id: 'to-read', label: t('library.menuToRead'), icon: 'mdi:clock-outline' })
    items.push({ id: 'have-read', label: t('library.menuHaveRead'), icon: 'mdi:check-all' })
    items.push({ id: 'authors', label: t('library.menuAuthors'), icon: 'mdi:account-group-outline' })
    items.push({ id: 'series', label: t('library.menuSeries'), icon: 'mdi:folder-outline' })
    items.push({ id: 'collections', label: t('library.menuCollections'), icon: 'mdi:bookshelf' })
  }

  if (!authStore.isSingleMode)
    items.push({ id: 'public-catalog', label: t('library.menuPublicCatalog'), icon: 'mdi:earth' })

  return items
})
const filtered = computed(() => !!searchQuery.value.trim() || selectedLang.value !== 'all'
  || (currentView.value === 'public-catalog' && publicTagFilter.value !== 'all'))

watch([currentView, searchQuery, selectedLang, publicTagFilter], ([view, search], [oldView, oldSearch]) => {
  clearTimeout(searchTimer)
  searching.value = false

  if (view !== 'public-catalog')
    return

  if (oldView === view && search !== oldSearch && search.trim()) {
    searching.value = true
    searchTimer = setTimeout(() => {
      searching.value = false
      loadPublic(1)
    }, 300)
  }
  else {
    loadPublic(1)
  }
})
watch(() => store.books.some(book => book.processStatus === 'processing'), (processing, _, cleanup) => {
  if (!processing)
    return

  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  async function poll() {
    try {
      await store.fetchBooks()
    }
    finally {
      if (!stopped)
        timer = setTimeout(poll, 3000)
    }
  }
  timer = setTimeout(poll, 3000)
  cleanup(() => {
    stopped = true
    clearTimeout(timer)
  })
}, { immediate: true })
watch(() => authStore.isAuthRefreshing, (isRefreshing) => {
  if (!isRefreshing)
    resolveInitialView()
}, { immediate: true })

function resetFilters() {
  searchQuery.value = ''
  selectedLang.value = 'all'
  publicTagFilter.value = 'all'
}
function openUpload() {
  if (networkStore.effectiveOffline) {
    toast.warn(t('network.needOnline'))

    return
  }

  isUploadModalOpen.value = true
}
function loadPublic(page: number, append = false, reuse = false) {
  store.fetchPublicBooks(
    page,
    publicTagFilter.value === 'all' ? undefined : publicTagFilter.value,
    searchQuery.value.trim() || undefined,
    selectedLang.value === 'all' ? undefined : selectedLang.value,
    append,
    reuse,
  )
}
function loadMorePublic() {
  if (!searching.value && store.publicHasMore)
    loadPublic(store.publicPage + 1, true)
}
function openBookInfo(book: Book) {
  router.push(AppRoutePaths.Book.Info(book.id))
}
function openEditModal(book: Book) {
  if (book.userId !== authStore.user?.id) {
    openDeletePrompt(book.id, true)

    return
  }

  selectedBookToEdit.value = book
  editModalOpen.value = true
}
function openDeletePrompt(id: number, hide = false) {
  if (store.isDeletingBook)
    return

  deleteTarget.value = { id, hide }
  isDeletePromptOpen.value = true
}
async function handleSaveEdit({ bookData, coverFile }: { bookData: Partial<Book>, coverFile: File | null }) {
  if (saving.value || store.isDeletingBook)
    return

  saving.value = true

  try {
    if (coverFile) {
      await store.updateBookCover(bookData.id!, coverFile)
      delete bookData.coverUrl
    }

    await store.updateBookInfo(bookData.id!, bookData)
    editModalOpen.value = false
    toast.success(t('library.bookUpdated'))
  }
  catch (e) {
    if (!(e instanceof Error && 'status' in e && e.status))
      toast.error(t('library.updateError'))
  }
  finally {
    saving.value = false
  }
}
async function handleDeleteBook() {
  const target = deleteTarget.value

  if (!target || store.isDeletingBook)
    return

  try {
    await store.deleteBook(target.id)
    isDeletePromptOpen.value = false
    editModalOpen.value = false
    selectedBookToEdit.value = null
    deleteTarget.value = null
    toast.success(t(target.hide ? 'library.bookHidden' : 'library.bookDeleted'))
  }
  catch (error) {
    // HTTP errors are already shown by the API interceptor. Transport
    // failures (including timeouts) don't always produce a toast there.
    if (!(error instanceof Error && 'status' in error && error.status))
      toast.error(t('library.deleteError'))
  }
}
function resolveInitialView() {
  if (initialAuthResolved || authStore.isAuthRefreshing)
    return

  initialAuthResolved = true

  if (!authStore.user && !authStore.isSingleMode && currentView.value !== 'public-catalog')
    currentView.value = 'public-catalog'
  else if (currentView.value === 'public-catalog')
    loadPublic(1, false, true)
}

onMounted(() => {
  // Прогреваем чанк страницы книги, чтобы первый переход не ждал загрузки модуля.
  void import('~/07.views/book.vue')

  resolveInitialView()
})
onUnmounted(() => {
  clearTimeout(searchTimer)
})
</script>

<template>
  <div class="library-page-scroll">
    <KitHoverRevealBg />

    <div class="library-view">
      <div class="library-layout">
        <LibrarySidebar
          v-model:is-mobile-menu-open="isMobileMenuOpen"
          :items="menuItems"
          :current-view="currentView"
          @select="(id) => currentView = id"
        />

        <div class="library-main">
          <LibraryHeader
            v-model:search="searchQuery"
            v-model:lang="selectedLang"
            v-model:tag="publicTagFilter"
            :lang-options="langOptions"
            :tag-options="tagOptions"
            :show-tag-filter="currentView === 'public-catalog'"
            :show-menu-btn="menuItems.length > 1"
            @open-menu="isMobileMenuOpen = true"
            @open-upload-modal="openUpload"
          />

          <PluginSlot v-if="currentView === 'reading-now'" position="library:summary" />
          <LibrarySkeletonGrid v-if="isInitialLoading" :show-title="true" />

          <LibraryPublicCatalog
            v-else-if="currentView === 'public-catalog'"
            :books="store.publicBooks"
            :is-loading="store.isPublicLoading || searching"
            :failed="store.publicError && !searching"
            :filtered="filtered"
            :has-more="store.publicHasMore"
            @reset="resetFilters"
            @retry="store.publicBooks.length ? loadMorePublic() : loadPublic(1)"
            @load-more="loadMorePublic"
            @open-book="openBookInfo"
            @edit-book="openEditModal"
          />

          <div v-else-if="store.books.length === 0 && store.isInitialized && store.booksError" class="empty-state error-state">
            <h2>{{ t('library.loadErrorTitle') }}</h2>
            <p>{{ t('library.loadErrorDesc') }}</p>
            <KitBtn class="retry-btn" icon="mdi:refresh" @click="store.fetchBooks()">
              {{ t('network.retryBtn') }}
            </KitBtn>
          </div>

          <div v-else-if="store.books.length === 0 && store.isInitialized" class="empty-state">
            <h2>{{ t('library.emptyStateTitle') }}</h2>
            <p v-if="authStore.user">
              {{ t('library.emptyStateAuth') }}
            </p>
            <p v-else>
              {{ t('library.emptyStateGuest') }}
            </p>
            <KitBtn
              v-if="authStore.user"
              class="retry-btn"
              icon="mdi:plus"
              @click="openUpload"
            >
              {{ t('library.addFirstBook') }}
            </KitBtn>
          </div>

          <LibraryPersonalGroups
            v-else
            v-model:active-folder="activeFolder"
            :groups="displayGroups"
            :filtered="filtered"
            :current-view="currentView"
            @reset="resetFilters"
            @show-books="currentView = 'books'"
            @open-book="openBookInfo"
            @edit-book="openEditModal"
          />
        </div>
      </div>

      <EditBookModal
        v-model:visible="editModalOpen"
        :book="selectedBookToEdit"
        :saving="saving"
        @save="handleSaveEdit"
        @delete="openDeletePrompt"
      />

      <UploadBookModal v-model:visible="isUploadModalOpen" />

      <KitPrompt
        v-model:visible="isDeletePromptOpen"
        :title="t(deleteTarget?.hide ? 'library.hidePromptTitle' : 'dictionary.deleteItem')"
        :description="t(deleteTarget?.hide ? 'library.hidePromptDesc' : 'library.deletePrompt')"
        :hide-input="true"
        :loading="store.isDeletingBook"
        :close-on-submit="false"
        :confirm-text="t(store.isDeletingBook
          ? (deleteTarget?.hide ? 'library.hidingBook' : 'library.deletingBook')
          : (deleteTarget?.hide ? 'library.hideBtn' : 'dictionary.deleteItem'))"
        :cancel-text="t('library.cancelBtn')"
        @submit="handleDeleteBook"
      />

      <footer class="library-footer">
        <div class="footer-links">
          <router-link :to="AppRoutePaths.About" class="footer-link">
            О сайте
          </router-link>
          <span class="dot">·</span>
          <router-link :to="AppRoutePaths.Privacy" class="footer-link">
            Конфиденциальность
          </router-link>
          <span class="dot">·</span>
          <router-link :to="AppRoutePaths.Copyright" class="footer-link">
            Правообладателям
          </router-link>
        </div>
      </footer>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.library-page-scroll {
  padding-top: var(--safe-area-top);
  padding-bottom: env(safe-area-inset-bottom, 0px);

  width: 100%;
  min-height: 100%;
  flex: 1 0 auto;
  box-sizing: border-box;

  display: flex;
  flex-direction: column;
}

.library-view {
  padding: 16px;
  max-width: 1300px;
  width: 100%;
  margin: 0 auto;
  flex: 1;
  display: flex;
  flex-direction: column;
  position: relative;
  z-index: 1;

  @include media-down(md) {
    padding: 8px;
  }
}

.library-layout {
  display: flex;
  align-items: flex-start;
  flex: 1;
  gap: 24px;
  height: 100%;
}

.library-main {
  flex-grow: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.empty-state {
  text-align: center;
  padding: 64px 24px;
  background-color: var(--bg-secondary-color);
  border-radius: 16px;
  border: 1px dashed var(--border-primary-color);
  h2 {
    margin-bottom: 12px;
    color: var(--fg-primary-color);
  }
  p {
    color: var(--fg-secondary-color);
  }
}

.error-state {
  border-color: var(--danger-color, var(--border-primary-color));
}

.retry-btn {
  margin-top: 20px;
}

.library-footer {
  padding: 16px;
  display: flex;
  justify-content: center;
  align-items: center;
  margin-top: auto;

  .footer-links {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .footer-link {
    color: var(--fg-secondary-color);
    font-size: 0.85rem;
    text-decoration: none;
    transition: color 0.2s ease;

    &:hover {
      color: var(--fg-primary-color);
    }
  }

  .dot {
    color: var(--border-secondary-color);
    font-size: 0.85rem;
  }
}
</style>
