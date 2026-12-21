<script setup lang="ts">
import type { DisplayGroup } from '../../model'
import type { Book } from '~/01.shared/types/models'
import { Icon } from '@iconify/vue'
import { useVirtualList } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import BookCard from '../book-card.vue'
import BooksVirtualGrid from './books-virtual-grid.vue'

interface Props {
  groups: DisplayGroup[]
  currentView: string
  filtered: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'reset'): void
  (e: 'showBooks'): void
  (e: 'openBook', book: Book): void
  (e: 'editBook', book: Book): void
}>()
const activeFolder = defineModel<string | null>('activeFolder')

const { t } = useI18n()

const descending = ref(false)
const emptyKeys: Record<string, string> = {
  'favorites': 'library.emptyFavorites',
  'to-read': 'library.emptyToRead',
  'have-read': 'library.emptyRead',
  'reading-now': 'library.emptyReading',
}

const canSortVolumes = computed(() => props.currentView === 'series'
  && props.groups[0]?.isFolderContent
  && props.groups[0].books?.some(book => book.seriesNumber != null))
const visibleGroups = computed(() => {
  if (!canSortVolumes.value)
    return props.groups

  const direction = descending.value ? -1 : 1

  return props.groups.map(group => ({
    ...group,
    books: group.books?.slice().sort((a, b) => {
      if (a.seriesNumber == null)
        return b.seriesNumber == null ? 0 : 1

      if (b.seriesNumber == null)
        return -1

      return direction * (a.seriesNumber - b.seriesNumber)
    }),
  }))
})
const emptyKey = computed(() => props.filtered ? 'library.noMatches' : emptyKeys[props.currentView] || 'library.emptySection')
// Only one folder index is active at a time.
const folders = computed(() => props.groups[0]?.folders ?? [])

const { list, containerProps, wrapperProps, scrollTo } = useVirtualList(folders, { itemHeight: 68 })

const virtualFolders = computed(() => folders.value.length > 50)
const visibleFolders = computed(() => virtualFolders.value ? list.value.map(item => item.data) : folders.value)

watch(folders, () => {
  if (virtualFolders.value && containerProps.ref.value)
    scrollTo(0)
})

function setFolderViewport(element: unknown) {
  containerProps.ref.value = element instanceof HTMLElement && virtualFolders.value ? element : null
}
function getFolderIcon(view: string) {
  if (view === 'authors')
    return 'mdi:account'

  if (view === 'series')
    return 'mdi:folder'

  if (view === 'collections')
    return 'mdi:bookshelf'

  return 'mdi:folder'
}
</script>

<template>
  <div class="library-groups">
    <template v-for="(group, index) in visibleGroups" :key="group.period || group.seriesName">
      <div class="series-section">
        <h3 v-if="!group.period || index === 0" class="series-title" :class="{ grouped: group.period }">
          <KitBtn
            v-if="group.isFolderContent"
            icon="mdi:arrow-left"
            :aria-label="t('reader.back')"
            variant="text"
            size="xs"
            class="back-btn"
            @click="activeFolder = null"
          />
          <Icon v-else :icon="group.icon || 'mdi:folder-outline'" />
          <span class="text">{{ group.seriesName }}</span>
          <KitBtn
            v-if="canSortVolumes"
            class="volume-sort"
            variant="tonal"
            size="sm"
            :prepend-icon="descending ? 'mdi:sort-numeric-descending' : 'mdi:sort-numeric-ascending'"
            :aria-label="t(descending ? 'library.volumesAscending' : 'library.volumesDescending')"
            @click="descending = !descending"
          >
            {{ t(descending ? 'library.volumesDescending' : 'library.volumesAscending') }}
          </KitBtn>
        </h3>
        <h4 v-if="group.period" class="reading-period">
          {{ t(group.period) }}
        </h4>

        <div v-if="!group.folders?.length && !group.books?.length" class="empty-state" role="status">
          <h2>{{ t(emptyKey) }}</h2>
          <KitBtn v-if="filtered" variant="tonal" @click="emit('reset')">
            {{ t('library.clearFilters') }}
          </KitBtn>
          <KitBtn v-else-if="currentView !== 'books'" variant="tonal" @click="emit('showBooks')">
            {{ t('library.menuBooks') }}
          </KitBtn>
        </div>

        <div
          v-else-if="group.folders"
          :ref="setFolderViewport"
          :class="{ 'folder-viewport': virtualFolders }"
          @scroll="containerProps.onScroll"
        >
          <div class="folders-list" v-bind="virtualFolders ? wrapperProps : {}">
            <button
              v-for="folder in visibleFolders"
              :key="folder.name"
              type="button"
              class="folder-item"
              @click="activeFolder = folder.name"
            >
              <Icon :icon="getFolderIcon(currentView)" class="folder-icon" />
              <span class="folder-name">{{ folder.name }}</span>
              <span class="folder-count">{{ folder.count }}</span>
            </button>
          </div>
        </div>

        <BooksVirtualGrid
          v-else-if="group.books && group.books.length > 48"
          :books="group.books"
          @open-book="emit('openBook', $event)"
          @edit-book="emit('editBook', $event)"
        />
        <div v-else class="books-grid">
          <BookCard
            v-for="book in group.books"
            :key="book.id"
            :book="book"
            @click="emit('openBook', book)"
            @edit="emit('editBook', book)"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style lang="scss" scoped>
.library-groups {
  display: flex;
  flex-direction: column;
  gap: 32px;
  padding-bottom: 24px;
}

.series-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.25rem;
  color: var(--fg-accent-color);
  margin: 0 0 16px 0;
  border-bottom: 2px solid var(--border-secondary-color);
  padding-bottom: 8px;
  min-height: 28px;
  overflow-wrap: anywhere;

  .volume-sort {
    flex-shrink: 0;
  }
  .back-btn {
    margin-right: -4px;
    margin-left: -8px;
  }
  .text {
    flex-grow: 1;
  }
}

.series-title.grouped {
  border-bottom: 0;
  padding-bottom: 0;
}

.reading-period {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 12px;
  color: var(--fg-secondary-color);
  font-size: 0.9rem;
  font-weight: 500;

  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--border-secondary-color);
  }
}

.folder-viewport {
  height: max(320px, calc(100dvh - 260px));
  overflow-y: auto;
}

.folders-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.folder-item {
  flex: 0 0 58px;
  text-align: start;
  font: inherit;
  min-width: 0;

  &:focus-visible {
    outline: 2px solid var(--fg-accent-color);
    outline-offset: -2px;
  }
  display: flex;
  align-items: center;
  background-color: var(--bg-secondary-color);
  padding: 16px;
  border-radius: 12px;
  border: 1px solid var(--border-secondary-color);
  cursor: pointer;
  transition: border-color 0.2s;

  &:hover {
    border-color: var(--fg-accent-color);
  }

  .folder-icon {
    font-size: 1.5rem;
    color: var(--fg-secondary-color);
    margin-right: 16px;
  }

  .folder-name {
    flex-grow: 1;
    font-size: 1.05rem;
    color: var(--fg-primary-color);
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .folder-count {
    font-size: 0.95rem;
    color: var(--fg-secondary-color);
    background-color: var(--bg-tertiary-color);
    padding: 2px 10px;
    border-radius: 99px;
  }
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
}

.books-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 24px;

  @include media-down(sm) {
    grid-template-columns: 1fr;
    gap: 12px;
  }
}
</style>
