import { and, gte, inArray } from 'drizzle-orm'
import { db } from '../db'
import { importDiagnostics } from '../db/schema'

/**
 * Workers and CLI backups do not share memory with the API. Only recent
 * activity should hold up a backup after an abandoned upload or worker exit.
 */
export async function hasActiveImport() {
  const row = await db.query.importDiagnostics.findFirst({
    columns: { id: true },
    where: and(gte(importDiagnostics.updated, Date.now() - 90_000), inArray(importDiagnostics.stage, ['upload', 'queued', 'queue', 'archive', 'parse', 'cover', 'pages', 'database'])),
  })

  return !!row
}

/**
 * Bound the total pause per dump. Under sustained traffic continue with
 * a single transfer instead of starving the nightly backup indefinitely.
 */
export function dumpPriority(log: (msg: string) => void, busy = hasActiveImport, sleep = (ms: number) => Bun.sleep(ms)) {
  let remaining = 300_000
  let checkAfter = 0
  let concurrency = 3

  // A transient failure reading diagnostics must not abort a partial backup.
  async function check() {
    try {
      return await busy()
    }
    catch {
      log('Could not check import activity, continuing backup')

      return false
    }
  }

  return async () => {
    if (Date.now() < checkAfter)
      return concurrency

    let active = await check()

    if (active && remaining > 0) {
      log('Pausing backup for active imports')

      while (active && remaining > 0) {
        await sleep(5000)
        remaining -= 5000
        active = await check()
      }

      log(active ? 'Resuming backup with one transfer' : 'Resuming backup')
    }

    concurrency = active ? 1 : 3
    checkAfter = Date.now() + 1000

    return concurrency
  }
}
