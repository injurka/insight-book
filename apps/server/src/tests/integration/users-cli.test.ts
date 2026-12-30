import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createClient } from '@libsql/client'
import { expect, it } from 'bun:test'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import * as schema from '../../db/schema'

it('assigns catalog tiers through the users CLI and rejects missing tiers without changing limits', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'insight-users-'))
  const database = path.join(scratch, 'main.sqlite')
  const client = createClient({ url: `file:${database}` })
  const db = drizzle(client, { schema })

  async function assign(tier: string, mode = 'multi') {
    const child = Bun.spawn({
      cmd: [Bun.argv[0], '--no-env-file', new URL('../../cli.ts', import.meta.url).pathname, 'tier', 'reader', tier],
      env: {
        NODE_ENV: 'test',
        AUTH_MODE: mode,
        DB_PATH: database,
        DATABASE_URL: `file:${database}`,
        CATALOG_DATABASE_URL: 'file::memory:',
        UPLOADS_PATH: path.join(scratch, 'uploads'),
      },
      stdout: 'pipe',
      stderr: 'pipe',
      signal: AbortSignal.timeout(5000),
    })
    const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])

    return { exit, output: out + err }
  }

  try {
    await migrate(db, { migrationsFolder: new URL('../../db/migrations', import.meta.url).pathname })
    await db.insert(schema.users).values({ username: 'reader', passwordHash: 'unused' })
    await db.insert(schema.subscriptionTiers).values({
      id: 'family',
      dailyTokenLimit: null,
      dailyBookLimit: 0,
      icon: '',
      gradient: '',
      accentColor: '',
      badgeEn: '',
      badgeRu: '',
      badgeZh: '',
      nameEn: '',
      nameRu: '',
      nameZh: '',
      descriptionEn: '',
      descriptionRu: '',
      descriptionZh: '',
      featuresEn: [],
      featuresRu: [],
      featuresZh: [],
    })

    const profile = () => db.query.users.findFirst({ columns: { subscriptionTier: true, tokenLimit: true, bookLimit: true } })
    const assigned = await assign('family')
    expect(assigned.exit, assigned.output).toBe(0)
    expect(await profile()).toEqual({ subscriptionTier: 'family', tokenLimit: null, bookLimit: 0 })

    const missing = await assign('premium')
    expect(missing.exit, missing.output).toBe(1)
    expect(await profile()).toEqual({ subscriptionTier: 'family', tokenLimit: null, bookLimit: 0 })

    await db.update(schema.subscriptionTiers).set({ dailyTokenLimit: 777, dailyBookLimit: null })
    const updated = await assign('family', 'single')
    expect(updated.exit, updated.output).toBe(0)
    expect(await profile()).toEqual({ subscriptionTier: 'family', tokenLimit: 777, bookLimit: null })
  }
  finally {
    client.close()
    await rm(scratch, { recursive: true, force: true })
  }
}, 20000)
