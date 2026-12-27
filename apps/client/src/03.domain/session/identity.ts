import { getAccessToken } from '~/00.infrastructure/http/auth-session.service'

export { authSessionIdentity, authSessionSnapshot } from '~/00.infrastructure/http/auth-session.service'

export function hasSessionToken() {
  return Boolean(getAccessToken())
}
