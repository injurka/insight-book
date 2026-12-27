<script setup lang="ts">
import { useHead } from '@unhead/vue'
import { useI18n } from 'vue-i18n'
import { AppRoutePaths } from '~/01.shared/constants/routes'
import { useReaderStore } from '~/05.modules/reader'
import { BookReaderView, MangaReaderView } from '~/05.modules/reader/views'

const store = useReaderStore()
const router = useRouter()
const route = useRoute()
const { t } = useI18n()

const isDraft = computed(() => store.currentBook?.type === 'manga' && store.currentBook.totalPages === 0)

async function openReaderBook(bookId: number, page?: number) {
  try {
    await store.openBookById(bookId, page)
  }
  catch {
    if (!store.failedMangaPage && route.path === AppRoutePaths.Reader)
      router.replace(AppRoutePaths.Home)
  }
}

useHead({
  title: computed(() => store.currentBook ? `${store.currentBook.title} — ${t('routes.reader')}` : t('routes.reader')),
})

onBeforeUnmount(() => {
  store.closeReader()
  void store.flushReadingProgress()
})
onMounted(async () => {
  const bookId = Number(route.query.bookId)
  const queryPage = route.query.page
  const parsedPage = queryPage ? Number(queryPage) : undefined
  const page = (parsedPage && !Number.isNaN(parsedPage)) ? parsedPage : undefined

  if (bookId) {
    await openReaderBook(bookId, page)

    if (route.path === AppRoutePaths.Reader && isDraft.value && store.currentBook?.id === bookId)
      await router.replace(AppRoutePaths.Book.Info(bookId))
  }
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
