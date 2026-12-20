import type { LocationQueryRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

export function useListQuery() {
  const route = useRoute()
  const router = useRouter()
  const path = route.path
  function read(key: string) {
    const value = route.query[key]

    return typeof value === 'string' ? value : ''
  }
  function pageNumber(key = 'page') {
    const value = Number(read(key))

    return Number.isSafeInteger(value) && value > 0 ? value : 1
  }
  function replace(query: LocationQueryRaw) {
    if (route.path === path)
      void router.replace({ path, query })
  }

  function merge(query: LocationQueryRaw) {
    replace({ ...route.query, ...query })
  }

  return { read, pageNumber, replace, merge }
}
