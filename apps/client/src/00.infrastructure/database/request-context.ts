import { captureQueryScope } from '~/01.shared/lib/query-keys'
import { getAppLanguage, getCacheScope } from './offline.service'

/** The request may finish after logout or a language change, even if the transport ignores abort. */
export function guardRequest(signal?: AbortSignal, targetLanguage?: string) {
  const scope = getCacheScope()
  const isCurrent = captureQueryScope()

  return () => {
    signal?.throwIfAborted()

    if (getCacheScope() !== scope || !isCurrent() || (targetLanguage && targetLanguage !== getAppLanguage()))
      throw new DOMException('Reading context changed', 'AbortError')
  }
}
