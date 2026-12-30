import type { Ref } from 'vue'
import { computed } from 'vue'
import { useBookStore } from '~/03.domain/book'
import { BookEntity } from '~/03.domain/book/entity'
import { useAuthStore } from '~/03.domain/session'
import { useBookManagementStore } from '~/04.features/manage-book'

export function useBookCover(coverInputRef: Readonly<Ref<HTMLInputElement | null>>) {
  const bookStore = useBookStore()
  const management = useBookManagementStore()
  const authStore = useAuthStore()

  const canEditCover = computed(() => BookEntity.canEditContent(bookStore.currentBookInfo, authStore.user?.id))

  function triggerCoverInput() {
    if (!canEditCover.value)
      return

    coverInputRef.value?.click()
  }

  function onCoverChange(e: Event) {
    const target = e.target as HTMLInputElement

    if (canEditCover.value && target.files?.length && bookStore.currentBookInfo)
      management.updateBookCover(bookStore.currentBookInfo.id, target.files[0])
  }

  return {
    canEditCover,
    triggerCoverInput,
    onCoverChange,
  }
}
