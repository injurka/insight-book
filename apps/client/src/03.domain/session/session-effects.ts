import type { InjectionKey } from 'vue'
import { hasInjectionContext, inject } from 'vue'

/** Integrations that require the application, beyond the identity and token lifecycle. */
export interface SessionEffects {
  beforeLogout: () => Promise<void>
  reset: () => void
  clearMemory: () => void
  sync: () => Promise<unknown>
  activate: () => Promise<void>
}

export const SESSION_EFFECTS: InjectionKey<SessionEffects> = Symbol('SessionEffects')

export function useSessionEffects() {
  return hasInjectionContext() ? inject(SESSION_EFFECTS, null) : null
}
