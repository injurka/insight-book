import { onMounted, ref, shallowRef } from 'vue'

export function useReport<T>(get: () => Promise<T>) {
  const data = shallowRef<T>()
  const error = ref('')
  const loading = ref(true)
  let latest = 0

  async function load() {
    const id = ++latest
    error.value = ''
    loading.value = true

    try {
      const result = await get()

      if (id === latest)
        data.value = result
    }
    catch (cause) {
      if (id === latest) {
        data.value = undefined
        error.value = cause instanceof Error ? cause.message : 'Не удалось загрузить данные'
      }
    }
    finally {
      if (id === latest)
        loading.value = false
    }
  }
  onMounted(load)

  return { data, error, loading, load }
}
