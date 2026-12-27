import { BASE_API_URL, providers } from '~/00.infrastructure/http/api-client'
import { getAuthContext } from '~/01.shared/lib/auth-context'

export function learningScope() {
  const { userId, isSingleMode } = getAuthContext()
  const id = userId ?? (isSingleMode ? 1 : null)

  return id ? JSON.stringify([BASE_API_URL, id, providers.getAppLanguage()]) : null
}
