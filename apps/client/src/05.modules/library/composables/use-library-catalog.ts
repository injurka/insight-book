import type { useLibraryDisplay } from './use-library-display'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useAuthStore } from '~/03.domain/session'
import { useLibraryStore } from '../store/library.store'

type CatalogFilters = Pick<ReturnType<typeof useLibraryDisplay>, 'searchQuery' | 'selectedLang' | 'publicTagFilter' | 'currentView'>

export function useLibraryCatalog({ searchQuery, selectedLang, publicTagFilter, currentView }: CatalogFilters) {
  const store = useLibraryStore()
  const authStore = useAuthStore()
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  const searching = ref(false)
  let initialAuthResolved = false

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
  watch(() => authStore.isAuthRefreshing, (isRefreshing) => {
    if (!isRefreshing)
      resolveInitialView()
  }, { immediate: true })

  function resetFilters() {
    searchQuery.value = ''
    selectedLang.value = 'all'
    publicTagFilter.value = 'all'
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
  function resolveInitialView() {
    if (initialAuthResolved || authStore.isAuthRefreshing)
      return

    initialAuthResolved = true

    if (!authStore.user && !authStore.isSingleMode && currentView.value !== 'public-catalog')
      currentView.value = 'public-catalog'
    else if (currentView.value === 'public-catalog')
      loadPublic(1, false, true)
  }

  onScopeDispose(() => clearTimeout(searchTimer))

  return {
    filtered,
    searching,
    loadPublic,
    loadMorePublic,
    resetFilters,
  }
}
