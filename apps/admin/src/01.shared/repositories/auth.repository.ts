import type { LoginResponse, MeResponse } from '~/01.shared/types/models'
import {
  AdminLoginResponseSchema,
  AdminMeResponseSchema,
  applyAcl,
} from '@injurka/insight-book-contracts'
import { api } from '~/01.shared/lib/api'

export interface IAuthRepository {
  login: (login: string, password: string) => Promise<LoginResponse>
  me: () => Promise<MeResponse>
  refresh: () => Promise<boolean>
  logout: () => Promise<void>
}

export class DefaultAuthRepository implements IAuthRepository {
  async login(login: string, password: string): Promise<LoginResponse> {
    const raw = await api.auth.login(login, password)

    return applyAcl(AdminLoginResponseSchema, raw, 'admin.auth.login')
  }

  async me(): Promise<MeResponse> {
    const raw = await api.auth.me()

    return applyAcl(AdminMeResponseSchema, raw, 'admin.auth.me')
  }

  async refresh(): Promise<boolean> {
    return api.auth.refresh()
  }

  async logout(): Promise<void> {
    return api.auth.logout()
  }
}

export const authRepository: IAuthRepository = new DefaultAuthRepository()
