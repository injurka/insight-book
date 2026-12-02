import type { UserDictItem } from '~/01.shared/types/models'
import { shallowRef } from 'vue'

/**
 * Shared reactive dictionary words list.
 * Lives in `01.shared` so `analysis.store`, `dictionary`, and `srs-training`
 * can read/update it without upward or cross-module circular dependencies.
 */
export const dictionaryWords = shallowRef<UserDictItem[]>([])
