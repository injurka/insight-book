import type { DisplayGroup } from '../model'
import type { Book } from '~/01.shared/types/models'
import { normalizeBookSearch } from '@injurka/insight-book-language-utils'
import { i18n } from '~/01.shared/locales/i18n'
import { useLibraryStore } from '../store/library.store'

const libraryViews = new Set(['reading-now', 'public-catalog', 'favorites', 'to-read', 'have-read', 'books', 'authors', 'collections', 'series'])

function queryValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function useLibraryDisplay() {
  const store = useLibraryStore()
  const route = useRoute()
  const router = useRouter()

  const searchQuery = ref('')
  const publicTagFilter = ref('all')
  const selectedLang = ref('all')
  const currentView = ref('reading-now')
  const activeFolder = ref<string | null>(null)

  const isSyncing = ref(false)

  // 1. Синхронизируем состояние приложения с URL при навигации "вперед/назад"
  watch(() => route.query, (query) => {
    isSyncing.value = true
    const view = queryValue(query.view)
    currentView.value = libraryViews.has(view) ? view : 'reading-now'
    activeFolder.value = queryValue(query.folder) || null
    searchQuery.value = queryValue(query.q)
    publicTagFilter.value = queryValue(query.tag) || 'all'
    selectedLang.value = queryValue(query.lang) || 'all'

    // Снимаем блокировку после того как все локальные вотчеры отработают
    nextTick(() => {
      isSyncing.value = false
    })
  }, { immediate: true })

  // 2. Сбрасываем папку, если пользователь вручную кликает на другой раздел
  watch(currentView, (newView, oldView) => {
    if (!isSyncing.value && newView !== oldView)
      activeFolder.value = null
  })

  // 3. Обновляем URL, если пользователь производит изменения в UI
  watch([currentView, activeFolder, searchQuery, selectedLang, publicTagFilter], ([view, folder, searchVal, langCode, tag]) => {
    if (isSyncing.value)
      return

    const query = { ...route.query } as Record<string, string | (string | null)[] | null | undefined>

    if (view === 'reading-now')
      delete query.view
    else
      query.view = view

    if (folder)
      query.folder = folder
    else
      delete query.folder

    if (searchVal)
      query.q = searchVal
    else
      delete query.q

    if (langCode && langCode !== 'all')
      query.lang = langCode
    else
      delete query.lang

    if (view === 'public-catalog' && tag !== 'all')
      query.tag = tag
    else
      delete query.tag

    router.replace({ query })
  }, { deep: true })

  const langOptions = computed(() => {
    const langs = new Set(currentView.value === 'public-catalog' ? store.publicLanguages : store.books.map(book => book.language))

    if (selectedLang.value !== 'all')
      langs.add(selectedLang.value)

    const opts = [{ label: i18n.global.t('library.allLanguages'), value: 'all' }]
    langs.forEach((langCode) => {
      const key = `library.lang${langCode.charAt(0).toUpperCase() + langCode.slice(1)}`
      const translated = i18n.global.t(key)
      opts.push({ label: translated !== key ? translated : langCode.toUpperCase(), value: langCode })
    })

    return opts
  })

  function getReadingGroups(books: Book[]): DisplayGroup[] {
    const t = i18n.global.t
    const header = { seriesName: t('library.menuReadingNow'), icon: 'mdi:book-open-page-variant-outline' }
    const now = Date.now()
    const day = 86_400_000
    const ranges = [
      { days: 7, key: 'library.readingWeek' },
      { days: 30, key: 'library.readingMonth' },
      { days: 180, key: 'library.readingHalfYear' },
      { days: Infinity, key: 'library.readingOlder' },
    ]
    const periods = new Map<string, Book[]>()
    const reading = books
      .filter(book => book.status === 'reading' || !book.status)
      .map(book => ({ book, time: Date.parse(book.progressUpdatedAt || book.updatedAt || '') }))
      .sort((a, b) => (b.time || 0) - (a.time || 0))

    for (const { book, time } of reading) {
      const age = (now - time) / day
      const period = ranges.find(range => age <= range.days)?.key ?? 'library.readingUndated'
      const group = periods.get(period)

      if (group)
        group.push(book)
      else
        periods.set(period, [book])
    }

    if (!periods.size)
      return [{ ...header, books: [] }]

    return Array.from(periods, ([period, books]) => ({ ...header, period, books }))
  }

  function getStatusGroup(view: string, books: Book[]): DisplayGroup[] | null {
    const t = i18n.global.t

    if (view === 'reading-now')
      return getReadingGroups(books)

    if (view === 'favorites')
      return [{ seriesName: t('library.menuFavorites'), icon: 'mdi:star-outline', books: books.filter(b => b.isFavorite) }]

    if (view === 'to-read')
      return [{ seriesName: t('library.menuToRead'), icon: 'mdi:clock-outline', books: books.filter(b => b.status === 'to-read') }]

    if (view === 'have-read')
      return [{ seriesName: t('library.menuHaveRead'), icon: 'mdi:check-all', books: books.filter(b => b.status === 'have-read') }]

    if (view === 'books')
      return [{ seriesName: t('library.menuBooks'), icon: 'mdi:book-open-blank-variant', books: [...books].sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime()) }]

    return null
  }

  const displayGroups = computed<DisplayGroup[]>(() => {
    const t = i18n.global.t
    const term = normalizeBookSearch(searchQuery.value)
    let filtered = store.books.filter((book) => {
      const matchLang = selectedLang.value === 'all' || book.language === selectedLang.value
      const matchSearch = normalizeBookSearch(book.title).includes(term)
        || (book.author && normalizeBookSearch(book.author).includes(term))

      return matchLang && matchSearch
    })

    if (activeFolder.value) {
      if (currentView.value === 'authors')
        filtered = filtered.filter(b => (b.author?.trim() || t('library.unknownAuthor')) === activeFolder.value)

      else if (currentView.value === 'collections')
        filtered = filtered.filter(b => (b.collection?.trim() || t('library.noCollection')) === activeFolder.value)

      else if (currentView.value === 'series')
        filtered = filtered.filter(b => (b.series?.trim() || t('library.singleBooks')) === activeFolder.value)

      return [{ seriesName: activeFolder.value, isFolderContent: true, books: filtered }]
    }

    const statusGroup = getStatusGroup(currentView.value, filtered)

    if (statusGroup)
      return statusGroup

    if (currentView.value === 'authors') {
      const counts: Record<string, number> = Object.create(null)
      filtered.forEach((b) => {
        const key = b.author?.trim() || t('library.unknownAuthor')
        counts[key] = (counts[key] || 0) + 1
      })
      const folders = Object.keys(counts).sort().map(k => ({ name: k, count: counts[k] }))

      return [{ seriesName: t('library.menuAuthors'), icon: 'mdi:account-group-outline', folders }]
    }

    if (currentView.value === 'collections') {
      const counts: Record<string, number> = Object.create(null)
      filtered.forEach((b) => {
        const key = b.collection?.trim() || t('library.noCollection')
        counts[key] = (counts[key] || 0) + 1
      })
      const folders = Object.keys(counts).sort().map(k => ({ name: k, count: counts[k] }))

      return [{ seriesName: t('library.menuCollections'), icon: 'mdi:bookshelf', folders }]
    }

    if (currentView.value === 'series') {
      const counts: Record<string, number> = Object.create(null)
      filtered.forEach((b) => {
        const key = b.series?.trim() || t('library.singleBooks')
        counts[key] = (counts[key] || 0) + 1
      })
      const folders = Object.keys(counts).sort().map(k => ({ name: k, count: counts[k] }))

      return [{ seriesName: t('library.menuSeries'), icon: 'mdi:folder-outline', folders }]
    }

    return []
  })

  return {
    searchQuery,
    publicTagFilter,
    selectedLang,
    currentView,
    activeFolder,
    langOptions,
    displayGroups,
  }
}
