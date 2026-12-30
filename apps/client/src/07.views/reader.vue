<script setup lang="ts">
import { useHead } from '@unhead/vue'
import { useI18n } from 'vue-i18n'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { bookQuery } from '~/01.shared/lib/book-navigation'
import { useReaderStore } from '~/05.modules/reader'
import { BookReaderView, MangaReaderView } from '~/05.modules/reader/views'

const store = useReaderStore()
const router = useRouter()
const route = useRoute()
const { t } = useI18n()

const isDraft = computed(() => store.currentBook?.type === 'manga' && store.currentBook.totalPages === 0)

watch([() => route.query.bookId, () => route.query.page, () => route.name], async ([id], [previous], onCleanup) => {
  if (route.path !== AppRoutePaths.Reader)
    return

  const target = bookQuery(route)

  if (!target || !('bookId' in target)) {
    await router.replace(AppRoutePaths.Home)

    return
  }

  const bookId = Number(target.bookId)
  const page = target.page ? Number(target.page) : undefined

  if (id === previous && page && isOpenBook(bookId)) {
    await followPage(bookId, page)

    return
  }

  let active = true
  onCleanup(() => {
    active = false
  })
  await openReaderBook(bookId, page, () => active)
}, { immediate: true })

async function followPage(bookId: number, page: number) {
  // Internal turns commit the page before synchronizing the URL.
  if (!store.isPageLoading && store.currentPage?.bookId === bookId && store.currentPage.pageNum === page)
    return

  try {
    await store.loadPage(bookId, page)
  }
  catch {
    // The reader keeps the previous page and offers a retry.
  }
}
async function openReaderBook(bookId: number, page: number | undefined, isActive: () => boolean) {
  try {
    await store.openBookById(bookId, page)

    if (isActive() && isDraft.value && store.currentBook?.id === bookId)
      await router.replace(AppRoutePaths.Book.Info(bookId))
  }
  catch {
    if (isActive() && !store.failedMangaPage)
      await router.replace(AppRoutePaths.Home)
  }
}
function isOpenBook(id: number) {
  return store.currentBook?.id === id && !isDraft.value
}

useHead({
  title: computed(() => store.currentBook ? `${store.currentBook.title} — ${t('routes.reader')}` : t('routes.reader')),
})

onBeforeUnmount(() => {
  store.closeReader()
  void store.flushReadingProgress()
})
</script>

<template>
  <div class="reader-page-wrapper">
    <template v-if="store.currentBook && !isDraft">
      <MangaReaderView v-if="store.currentBook.type === 'manga'" />
      <BookReaderView v-else />
    </template>
  </div>
</template>

<style scoped>
.reader-page-wrapper {
  width: 100%;
  height: 100%;
}

.reader-page-wrapper.reader-page-wrapper {
  min-height: 0;
}
</style>
