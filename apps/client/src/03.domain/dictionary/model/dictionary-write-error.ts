import { i18n } from '~/01.shared/locales/i18n'

export function dictionaryWriteError(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'DICTIONARY_SYNC_PENDING')
    return i18n.global.t('dictionary.syncPending')

  return fallback
}
