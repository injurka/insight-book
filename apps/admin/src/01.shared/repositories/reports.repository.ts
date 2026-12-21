import { AiReportSchema, applyAcl, AttentionSchema, AuditReportSchema, BookReviewSchema, ImportReportSchema, PluginReviewSchema, RetentionReportSchema, SystemReportSchema } from '@injurka/insight-book-contracts'
import { request } from '~/01.shared/lib/api'

export const reports = {
  async ai(days: number) {
    return applyAcl(AiReportSchema, await request<unknown>('/api/admin/reports/ai', { query: { days } }), 'reports.ai')
  },
  async retention() {
    return applyAcl(RetentionReportSchema, await request<unknown>('/api/admin/reports/retention'), 'reports.retention')
  },
  async attention() {
    return applyAcl(AttentionSchema, await request<unknown>('/api/admin/reports/attention'), 'reports.attention')
  },
  async system() {
    return applyAcl(SystemReportSchema, await request<unknown>('/api/admin/reports/system'), 'reports.system')
  },
  async imports(
    page: number,
    kind?: string,
    status?: string,
    id?: string,
  ) {
    return applyAcl(ImportReportSchema, await request<unknown>('/api/admin/reports/imports', { query: { page, kind, status, id } }), 'reports.imports')
  },
  async audit(page: number, entity?: string, target?: string) {
    return applyAcl(AuditReportSchema, await request<unknown>('/api/admin/reports/audit', { query: { page, entity, target } }), 'reports.audit')
  },
  async book(id: number) {
    return applyAcl(BookReviewSchema, await request<unknown>(`/api/admin/books/${id}/review`), 'review.book')
  },
  async plugin(id: string, version: string) {
    return applyAcl(PluginReviewSchema, await request<unknown>(`/api/admin/plugins/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/review`), 'review.plugin')
  },
}
