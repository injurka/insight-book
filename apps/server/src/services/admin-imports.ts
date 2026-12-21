import type { ImportKind, ImportReport } from '@injurka/insight-book-contracts'
import { and, count, desc, eq, getTableColumns, gt, gte, isNotNull, notInArray, or, sql } from 'drizzle-orm'
import { db } from '../db'
import { dumpLogs, importDiagnostics as imports } from '../db/schema'
import { IMPORT_RETENTION_MS } from './import-diagnostics'

interface ImportFilters {
  kind?: ImportKind
  page?: number
  status?: 'active' | 'errors' | 'done'
  id?: string
}

export async function importReport({ kind, page = 1, status, id }: ImportFilters): Promise<ImportReport> {
  const filters = {
    active: notInArray(imports.stage, ['done', 'failed']),
    errors: or(isNotNull(imports.error), eq(imports.stage, 'failed'), gt(imports.writeErrors, 0)),
    done: eq(imports.stage, 'done'),
  }
  const where = and(
    gte(imports.updated, Date.now() - IMPORT_RETENTION_MS),
    kind && eq(imports.kind, kind),
    status && filters[status],
    id ? eq(imports.id, id) : undefined,
  )
  const [data, [total]] = await Promise.all([
    db.select({
      ...getTableColumns(imports),
      overlapsDump: sql<number>`exists (
        select 1 from ${dumpLogs}
        where unixepoch(${dumpLogs.createdAt}) <= ${imports.updated} / 1000
          and coalesce(
            unixepoch(${dumpLogs.completedAt}) * 1000 + 999,
            case when ${dumpLogs.status} = 'in-progress' then
              case when ${dumpLogs.heartbeat} >= ${Date.now() - 45_000} then ${Date.now()} else ${dumpLogs.heartbeat} end
            end
          ) >= coalesce(${imports.started}, ${imports.updated})
      )`.mapWith(Boolean),
    }).from(imports).where(where).orderBy(desc(imports.updated), desc(imports.id)).limit(25).offset((page - 1) * 25),
    db.select({ value: count() }).from(imports).where(where),
  ])

  return { data, total: total.value }
}
