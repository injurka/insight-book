import type { InjectionKey } from 'vue'
import type { IAdminRepository } from '~/01.shared/repositories/admin.repository'
import type { IAuthRepository } from '~/01.shared/repositories/auth.repository'
import { hasInjectionContext, inject } from 'vue'
import { adminRepository } from '~/01.shared/repositories/admin.repository'
import { authRepository } from '~/01.shared/repositories/auth.repository'
import { reports } from '~/01.shared/repositories/reports.repository'

export interface Repositories {
  reports: typeof reports
  auth: IAuthRepository
  admin: IAdminRepository
}

export const defaultRepositories: Repositories = {
  reports,
  auth: authRepository,
  admin: adminRepository,
}

export const REPOS_INJECTION_KEY = Symbol('Repositories') as InjectionKey<Repositories>

export function useRepos(): Repositories {
  if (hasInjectionContext())
    return inject(REPOS_INJECTION_KEY, defaultRepositories)

  return defaultRepositories
}
