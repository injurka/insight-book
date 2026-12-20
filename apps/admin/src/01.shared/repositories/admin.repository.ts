import type { LlmAnalysisDomain, WordAnalysisFeedbackQuery, WordAnalysisFeedbackQueue, WordAnalysisFeedbackTarget } from '@injurka/insight-book-contracts'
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
import {
  AdminAnalyticsOverviewSchema,
  AdminCustomFunnelResponseSchema,
  AdminEventsCleanupResultSchema,
  AdminEventsOverviewSchema,
  AdminEventStreamResponseSchema,
  AdminSubscriptionTierSchema,
  AdminSuccessResponseSchema,
  AdminUserDetailedAnalyticsSchema,
  AdminUserDetailSchema,
  AdminUserEventsResponseSchema,
  AdminUserMutationResponseSchema,
  AdminUserRowSchema,
  applyAcl,
  CatalogPluginRecordSchema,
  createPaginatedResponseSchema,
  DashboardStatsSchema,
  LlmAnalysisSchema,
  PendingBookSchema,
  PendingPluginSchema,
  PublicBookSchema,
  WordAnalysisFeedbackQueueSchema,
} from '@injurka/insight-book-contracts'
import { z } from 'zod'
import { api } from '~/01.shared/lib/api'

const PaginatedUsersSchema = createPaginatedResponseSchema(AdminUserRowSchema)
const PaginatedPublicBooksSchema = createPaginatedResponseSchema(PublicBookSchema)
const SubscriptionTierListSchema = z.array(AdminSubscriptionTierSchema)
const PendingBooksListSchema = z.array(PendingBookSchema)
const PendingPluginsListSchema = z.array(PendingPluginSchema)
const CatalogPluginsListSchema = z.array(CatalogPluginRecordSchema)

export interface ListUsersQuery {
  page?: number
  limit?: number
  search?: string
  segment?: UserLifecycleSegment | 'all'
  sortBy?: AdminUserSortBy
  sortDir?: SortDirection
}

export interface ListEventsQuery {
  page?: number
  limit?: number
  event?: string
  category?: ProductEventCategory | 'all'
  targetUserId?: number
  days?: number
  date?: string
}

export interface IAdminRepository {
  listWordAnalysisFeedback: (query: WordAnalysisFeedbackQuery, signal?: AbortSignal) => Promise<WordAnalysisFeedbackQueue>
  getWordAnalysisFeedback: (cacheKey: string, revision: string, signal?: AbortSignal) => Promise<LlmAnalysisDomain>
  regenerateWordAnalysis: (target: WordAnalysisFeedbackTarget) => Promise<LlmAnalysisDomain>
  stats: () => Promise<DashboardStats>
  analyticsOverview: (days?: number) => Promise<AdminAnalyticsOverview>
  analyticsEventsOverview: (days?: number) => Promise<AdminEventsOverview>
  analyticsCustomFunnel: (steps: string[], days?: number) => Promise<AdminCustomFunnelResponse>
  listAnalyticsEvents: (opts?: ListEventsQuery) => Promise<AdminEventStreamResponse>
  cleanupAnalyticsEvents: (retentionDays?: number) => Promise<AdminEventsCleanupResult>
  getSubscriptionTiers: () => Promise<SubscriptionTier[]>
  createSubscriptionTier: (data: SubscriptionTierInput) => Promise<SubscriptionTier>
  updateSubscriptionTier: (id: string, data: SubscriptionTierInput) => Promise<SubscriptionTier>
  deleteSubscriptionTier: (id: string) => Promise<{ success: boolean }>
  listUsers: (opts?: ListUsersQuery) => Promise<PaginatedResponse<UserRow>>
  getUser: (id: number) => Promise<UserDetail>
  getUserAnalytics: (id: number) => Promise<AdminUserDetailedAnalytics>
  getUserEvents: (id: number, opts?: Omit<ListEventsQuery, 'targetUserId'>) => Promise<AdminUserEventsResponse>
  createUser: (data: { username: string, password: string, role?: string, email?: string | null, subscriptionTier?: string, tokenLimit?: number | null, bookLimit?: number | null }) => Promise<{ success: boolean, user: Record<string, unknown> | null }>
  updateUser: (id: number, data: Record<string, unknown>) => Promise<{ success: boolean, user: Record<string, unknown> | null }>
  deleteUser: (id: number) => Promise<{ success: boolean }>
  pendingBooks: () => Promise<PendingBook[]>
  listPublicBooks: (opts?: { page?: number, limit?: number, search?: string }) => Promise<PaginatedResponse<PublicBook>>
  deleteBook: (id: number) => Promise<{ success: boolean }>
  setBookStatus: (id: number, status: 'approved' | 'rejected', reason?: string) => Promise<{ success: boolean }>
  pendingPlugins: () => Promise<PendingPlugin[]>
  listPlugins: (status?: string) => Promise<CatalogPlugin[]>
  setPluginStatus: (id: string, version: string, status: 'approved' | 'rejected', reason?: string) => Promise<Record<string, unknown>>
  deletePlugin: (id: string) => Promise<{ success: boolean }>
  downloadPlugin: (id: string, version: string) => Promise<Blob>
}

export class DefaultAdminRepository implements IAdminRepository {
  async listWordAnalysisFeedback(query: WordAnalysisFeedbackQuery, signal?: AbortSignal) {
    return applyAcl(WordAnalysisFeedbackQueueSchema, await api.admin.listWordAnalysisFeedback(query, signal), 'admin.listWordAnalysisFeedback')
  }

  async getWordAnalysisFeedback(cacheKey: string, revision: string, signal?: AbortSignal) {
    return applyAcl(LlmAnalysisSchema, await api.admin.getWordAnalysisFeedback(cacheKey, revision, signal), 'admin.getWordAnalysisFeedback')
  }

  async regenerateWordAnalysis(target: WordAnalysisFeedbackTarget) {
    return applyAcl(LlmAnalysisSchema, await api.admin.regenerateWordAnalysis(target), 'admin.regenerateWordAnalysis')
  }

  async stats() {
    return applyAcl(DashboardStatsSchema, await api.admin.stats(), 'admin.stats')
  }

  async analyticsOverview(days?: number) {
    return applyAcl(AdminAnalyticsOverviewSchema, await api.admin.analyticsOverview(days), 'admin.analyticsOverview')
  }

  async analyticsEventsOverview(days?: number) {
    return applyAcl(AdminEventsOverviewSchema, await api.admin.analyticsEventsOverview(days), 'admin.analyticsEventsOverview')
  }

  async analyticsCustomFunnel(steps: string[], days?: number) {
    return applyAcl(AdminCustomFunnelResponseSchema, await api.admin.analyticsCustomFunnel(steps, days), 'admin.analyticsCustomFunnel')
  }

  async listAnalyticsEvents(opts?: ListEventsQuery) {
    return applyAcl(AdminEventStreamResponseSchema, await api.admin.listAnalyticsEvents(opts), 'admin.listAnalyticsEvents')
  }

  async cleanupAnalyticsEvents(retentionDays?: number) {
    return applyAcl(AdminEventsCleanupResultSchema, await api.admin.cleanupAnalyticsEvents(retentionDays), 'admin.cleanupAnalyticsEvents')
  }

  async getSubscriptionTiers() {
    return applyAcl(SubscriptionTierListSchema, await api.admin.getSubscriptionTiers(), 'admin.getSubscriptionTiers')
  }

  async createSubscriptionTier(data: SubscriptionTierInput) {
    return applyAcl(AdminSubscriptionTierSchema, await api.admin.createSubscriptionTier(data), 'admin.createSubscriptionTier')
  }

  async updateSubscriptionTier(id: string, data: SubscriptionTierInput) {
    return applyAcl(AdminSubscriptionTierSchema, await api.admin.updateSubscriptionTier(id, data), 'admin.updateSubscriptionTier')
  }

  async deleteSubscriptionTier(id: string) {
    return applyAcl(AdminSuccessResponseSchema, await api.admin.deleteSubscriptionTier(id), 'admin.deleteSubscriptionTier')
  }

  async listUsers(opts?: ListUsersQuery) {
    return applyAcl(PaginatedUsersSchema, await api.admin.listUsers(opts), 'admin.listUsers')
  }

  async getUser(id: number) {
    return applyAcl(AdminUserDetailSchema, await api.admin.getUser(id), 'admin.getUser')
  }

  async getUserAnalytics(id: number) {
    return applyAcl(AdminUserDetailedAnalyticsSchema, await api.admin.getUserAnalytics(id), 'admin.getUserAnalytics')
  }

  async getUserEvents(id: number, opts?: Omit<ListEventsQuery, 'targetUserId'>) {
    return applyAcl(AdminUserEventsResponseSchema, await api.admin.getUserEvents(id, opts), 'admin.getUserEvents')
  }

  async createUser(data: Parameters<IAdminRepository['createUser']>[0]) {
    return applyAcl(AdminUserMutationResponseSchema, await api.admin.createUser(data), 'admin.createUser')
  }

  async updateUser(id: number, data: Record<string, unknown>) {
    return applyAcl(AdminUserMutationResponseSchema, await api.admin.updateUser(id, data), 'admin.updateUser')
  }

  async deleteUser(id: number) {
    return applyAcl(AdminSuccessResponseSchema, await api.admin.deleteUser(id), 'admin.deleteUser')
  }

  async pendingBooks() {
    return applyAcl(PendingBooksListSchema, await api.admin.pendingBooks(), 'admin.pendingBooks')
  }

  async listPublicBooks(opts?: { page?: number, limit?: number, search?: string }) {
    return applyAcl(PaginatedPublicBooksSchema, await api.admin.publicBooks(opts), 'admin.listPublicBooks')
  }

  async deleteBook(id: number) {
    return applyAcl(AdminSuccessResponseSchema, await api.admin.deleteBook(id), 'admin.deleteBook')
  }

  async setBookStatus(id: number, status: 'approved' | 'rejected', reason?: string) {
    return applyAcl(AdminSuccessResponseSchema, await api.admin.setBookStatus(id, status, reason), 'admin.setBookStatus')
  }

  async pendingPlugins() {
    return applyAcl(PendingPluginsListSchema, await api.admin.pendingPlugins(), 'admin.pendingPlugins')
  }

  async listPlugins(status?: string) {
    return applyAcl(CatalogPluginsListSchema, await api.admin.listPlugins(status), 'admin.listPlugins')
  }

  async setPluginStatus(
    id: string,
    version: string,
    status: 'approved' | 'rejected',
    reason?: string,
  ) {
    return api.admin.setPluginStatus(
      id,
      version,
      status,
      reason,
    )
  }

  async deletePlugin(id: string) {
    return applyAcl(AdminSuccessResponseSchema, await api.admin.deletePlugin(id), 'admin.deletePlugin')
  }

  async downloadPlugin(id: string, version: string) {
    return api.admin.downloadPlugin(id, version)
  }
}

export const adminRepository: IAdminRepository = new DefaultAdminRepository()
