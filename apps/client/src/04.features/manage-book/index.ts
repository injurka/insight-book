import { useBookAnalysis } from './model/analyze-book'
import { useMangaManagement } from './model/manage-manga'
import { useBookEditing } from './model/update-book'

/** Both shelf and detail screens observe the same in-flight operations. */
export const useBookManagementStore = defineStore('book-management', () => ({
  ...useBookAnalysis(),
  ...useMangaManagement(),
  ...useBookEditing(),
}))
