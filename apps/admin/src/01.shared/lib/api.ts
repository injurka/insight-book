import type { WordAnalysisFeedbackQuery, WordAnalysisFeedbackTarget } from '@injurka/insight-book-contracts'
import type {
  AdminAnalyticsOverview,
  AdminCustomFunnelResponse,
  AdminEventsCleanupResult,
  AdminEventsOverview,
  AdminEventStreamResponse,
  AdminUserDetailedAnalytics,
  AdminUserEventsResponse,
  AdminUserSortBy,
  CatalogPlugin,
  DashboardStats,
  LoginResponse,
  MeResponse,
  PaginatedResponse,
  PendingBook,
  PendingPlugin,
  ProductEventCategory,
  PublicBook,
  SortDirection,
  SubscriptionTier,
  SubscriptionTierInput,
  UserDetail,
  UserLifecycleSegment,
  UserRow,
} from '~/01.shared/types/models'
import { ofetch } from 'ofetch'
import {
  clearAdminSession,
  getAdminAccessToken,
  isAdminTokenExpiringSoon,
  logoutAdminSession,
  refreshAdminSession,
} from '~/01.shared/lib/auth-session'
import { API_URL } from '~/01.shared/lib/env'

export const BASE_API_URL = API_URL

export function resolveMediaUrl(url?: string | null): string | null {
  if (!url)
    return null

  if (/^(?:https?:|data:|blob:)/i.test(url))
    return url

  const cleanPath = url.startsWith('/') ? url : `/${url}`

  return `${BASE_API_URL.replace(/\/$/, '')}${cleanPath}`
}

/** -- providers (внедряются через configureApi) -- */
export interface ApiProviders {
  getToken?: () => string | null
  onUnauthorized?: () => void
  fetchImpl?: typeof fetch
}

const providers: Required<ApiProviders> = {
  getToken: () => getAdminAccessToken(),
  onUnauthorized: () => {},
  fetchImpl: (...args) => globalThis.fetch(...args),
}

let unauthorizedDispatched = false

export function configureApi(overrides: ApiProviders) {
  Object.assign(providers, overrides)
  unauthorizedDispatched = false
}

function getRequestPathname(input: RequestInfo | URL): string {
  const raw = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url

  try {
    return new URL(raw, 'http://localhost').pathname
  }
  catch {
    return raw
  }
}

function isAuthCredentialEndpoint(pathname: string): boolean {
  return pathname.endsWith('/api/auth/session/login')
    || pathname.endsWith('/api/auth/session/refresh')
    || pathname.endsWith('/api/auth/session/logout')
}

function withAuthorizationHeader(init: RequestInit | undefined, token: string | null): RequestInit {
  const headers = new Headers(init?.headers || {})

  if (token)
    headers.set('Authorization', `Bearer ${token}`)
  else
    headers.delete('Authorization')

  return {
    ...init,
    headers,
  }
}

async function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const pathname = getRequestPathname(input)
  const isAuthRoute = isAuthCredentialEndpoint(pathname)

  if (isAuthRoute) {
    return providers.fetchImpl(input, {
      ...init,
      credentials: 'include',
    })
  }

  if (providers.getToken() && isAdminTokenExpiringSoon())
    await refreshAdminSession(BASE_API_URL, providers.fetchImpl)

  const initialToken = providers.getToken()
  const initialInit = withAuthorizationHeader(init, initialToken)
  const response = await providers.fetchImpl(input, initialInit)

  if (response.status !== 401) {
    unauthorizedDispatched = false

    return response
  }

  // Singleflight silent refresh via HttpOnly cookie + retry AT MOST ONCE
  const refreshed = await refreshAdminSession(BASE_API_URL, providers.fetchImpl)

  if (!refreshed) {
    clearAdminSession()

    return response
  }

  const freshToken = providers.getToken()

  if (!freshToken) {
    clearAdminSession()

    return response
  }

  const retriedResponse = await providers.fetchImpl(input, withAuthorizationHeader(init, freshToken))

  if (retriedResponse.status === 401)
    clearAdminSession()
  else
    unauthorizedDispatched = false

  return retriedResponse
}

/** -- ofetch client -- */
export const request = ofetch.create({
  baseURL: BASE_API_URL,
  async onResponseError({ request: req, response, options }) {
    const msg = response._data?.error || response._data?.message || `HTTP ${response.status}`
    const opts = options as { silentErrors?: boolean }
    const pathname = typeof req === 'string' ? getRequestPathname(req) : ''
    const isAuthRoute = isAuthCredentialEndpoint(pathname)

    if (response.status === 401 && !opts.silentErrors && !isAuthRoute) {
      clearAdminSession()

      if (!unauthorizedDispatched) {
        unauthorizedDispatched = true
        providers.onUnauthorized()
      }
    }

    throw new Error(msg)
  },
}, {
  fetch: authorizedFetch as typeof globalThis.fetch,
})

/** -- raw API (используется ТОЛЬКО репозиториями) -- */
export const api = {
  auth: {
    login: (login: string, password: string) =>
      request<LoginResponse>('/api/auth/session/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login, password }),
      }),
    me: () =>
      request<MeResponse>('/api/auth/me'),
    refresh: () =>
      refreshAdminSession(BASE_API_URL, providers.fetchImpl),
    logout: () =>
      logoutAdminSession(BASE_API_URL, providers.fetchImpl),
  },
  admin: {
    listWordAnalysisFeedback: (query: WordAnalysisFeedbackQuery, signal?: AbortSignal) =>
      request<unknown>('/api/admin/word-analysis-feedback', { query, signal }),
    getWordAnalysisFeedback: (cacheKey: string, revision: string, signal?: AbortSignal) =>
      request<unknown>(`/api/admin/word-analysis-feedback/${encodeURIComponent(cacheKey)}/${encodeURIComponent(revision)}`, { signal }),
    regenerateWordAnalysis: ({ word, language, targetLanguage, revision }: WordAnalysisFeedbackTarget) =>
      request<unknown>('/api/llm/word-analysis/regenerate', {
        method: 'POST',
        body: JSON.stringify({ word, language, targetLanguage, expectedRevision: revision }),
        headers: { 'Content-Type': 'application/json' },
        timeout: 125_000,
        retry: 0,
      }),

    getSubscriptionTiers: () =>
      request<SubscriptionTier[]>('/api/admin/subscription-tiers'),

    createSubscriptionTier: (data: SubscriptionTierInput) =>
      request<SubscriptionTier>('/api/admin/subscription-tiers', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      }),

    updateSubscriptionTier: (id: string, data: SubscriptionTierInput) =>
      request<SubscriptionTier>(`/api/admin/subscription-tiers/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      }),

    deleteSubscriptionTier: (id: string) =>
      request<{ success: boolean }>(`/api/admin/subscription-tiers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    stats: () =>
      request<DashboardStats>('/api/admin/stats'),

    analyticsOverview: (days: number = 30) =>
      request<AdminAnalyticsOverview>('/api/admin/analytics/overview', { query: { days } }),

    analyticsEventsOverview: (days: number = 30) =>
      request<AdminEventsOverview>('/api/admin/analytics/events/overview', { query: { days } }),

    analyticsCustomFunnel: (steps: string[], days: number = 30) =>
      request<AdminCustomFunnelResponse>('/api/admin/analytics/events/funnel', {
        query: { steps: steps.join(','), days },
      }),

    listAnalyticsEvents: (opts: {
      page?: number
      limit?: number
      event?: string
      category?: ProductEventCategory | 'all'
      targetUserId?: number
    } = {}) =>
      request<AdminEventStreamResponse>('/api/admin/analytics/events', { query: opts as Record<string, unknown> }),

    cleanupAnalyticsEvents: (retentionDays?: number) =>
      request<AdminEventsCleanupResult>('/api/admin/analytics/events/cleanup', {
        method: 'POST',
        body: JSON.stringify(retentionDays ? { retentionDays } : {}),
        headers: { 'Content-Type': 'application/json' },
      }),

    listUsers: (opts: {
      page?: number
      limit?: number
      search?: string
      segment?: UserLifecycleSegment | 'all'
      sortBy?: AdminUserSortBy
      sortDir?: SortDirection
    } = {}) =>
      request<PaginatedResponse<UserRow>>('/api/admin/users', { query: opts as Record<string, unknown> }),

    getUser: (id: number) =>
      request<UserDetail>(`/api/admin/users/${id}`),

    getUserAnalytics: (id: number) =>
      request<AdminUserDetailedAnalytics>(`/api/admin/users/${id}/analytics`),

    getUserEvents: (id: number, opts: {
      page?: number
      limit?: number
      event?: string
      category?: ProductEventCategory | 'all'
      days?: number
      date?: string
    } = {}) =>
      request<AdminUserEventsResponse>(`/api/admin/users/${id}/events`, { query: opts as Record<string, unknown> }),

    createUser: (data: {
      username: string
      password: string
      role?: string
      email?: string | null
      subscriptionTier?: string
      tokenLimit?: number | null
      bookLimit?: number | null
    }) =>
      request<{ success: boolean, user: Record<string, unknown> | null }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      }),

    updateUser: (id: number, data: Record<string, unknown>) =>
      request<{ success: boolean, user: Record<string, unknown> | null }>(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      }),

    deleteUser: (id: number) =>
      request<{ success: boolean }>(`/api/admin/users/${id}`, { method: 'DELETE' }),

    pendingBooks: () =>
      request<PendingBook[]>('/api/admin/books/pending'),

    publicBooks: (opts: { page?: number, limit?: number, search?: string } = {}) =>
      request<PaginatedResponse<PublicBook>>('/api/admin/books/public', { query: opts as Record<string, unknown> }),

    deleteBook: (id: number) =>
      request<{ success: boolean }>(`/api/admin/books/${id}`, { method: 'DELETE' }),

    setBookStatus: (id: number, status: 'approved' | 'rejected', reason?: string) =>
      request<{ success: boolean }>(`/api/admin/books/${id}/public-status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
        headers: { 'Content-Type': 'application/json' },
      }),

    pendingPlugins: () =>
      request<PendingPlugin[]>('/api/admin/plugins/pending'),

    listPlugins: (status?: string) =>
      request<CatalogPlugin[]>(status ? `/api/admin/plugins?status=${encodeURIComponent(status)}` : '/api/admin/plugins'),

    setPluginStatus: (
      id: string,
      version: string,
      status: 'approved' | 'rejected',
      reason?: string,
    ) =>
      request<Record<string, unknown>>(`/api/admin/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
        headers: { 'Content-Type': 'application/json' },
      }),

    deletePlugin: (id: string) =>
      request<{ success: boolean }>(`/api/admin/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' }),

    downloadPlugin: (id: string, version: string) =>
      request<Blob, 'blob'>(`/api/admin/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/download`, {
        responseType: 'blob',
      }),
  },
}
