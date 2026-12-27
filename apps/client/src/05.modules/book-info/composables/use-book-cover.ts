import { ref } from 'vue'
import { useBookStore } from '~/03.domain/book'
import { useAuthStore } from '~/03.domain/session'
import { useBookManagementStore } from '~/04.features/manage-book'

export function useBookCover() {
  const bookStore = useBookStore()
  const management = useBookManagementStore()
  const authStore = useAuthStore()

  const coverInputRef = ref<HTMLInputElement | null>(null)

  function triggerCoverInput() {
    if (!authStore.user)
      return

    coverInputRef.value?.click()
  }

  function onCoverChange(e: Event) {
    const target = e.target as HTMLInputElement

    if (target.files && target.files.length > 0 && bookStore.currentBookInfo)
      management.updateBookCover(bookStore.currentBookInfo.id, target.files[0])
  }

  return {
    coverInputRef,
    triggerCoverInput,
    onCoverChange,
  }
}
