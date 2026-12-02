export interface AuthContextSnapshot {
  userId: number | null
  isSingleMode: boolean
}

type AuthContextProvider = () => AuthContextSnapshot

const defaultProvider: AuthContextProvider = () => ({
  userId: null,
  isSingleMode: false,
})

let authContextProvider: AuthContextProvider = defaultProvider

/**
 * Registers the active auth context provider (owned by `useAuthStore`).
 * Decouples low-level repositories from Pinia stores to prevent circular imports.
 */
export function registerAuthContext(provider: AuthContextProvider): void {
  authContextProvider = provider
}

export function resetAuthContext(): void {
  authContextProvider = defaultProvider
}

export function getAuthContext(): AuthContextSnapshot {
  return authContextProvider()
}
