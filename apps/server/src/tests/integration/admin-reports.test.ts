import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'bun:test'

it('restricts admin reports and audits role, limit and tier changes through the API', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'insight-admin-'))

  try {
    const database = path.join(scratch, 'main.sqlite')
    const child = Bun.spawn({
      cmd: [Bun.argv[0], '--no-env-file', new URL('./fixtures/admin-reports-scenario.ts', import.meta.url).pathname],
      env: {
        NODE_ENV: 'test',
        AUTH_MODE: 'multi',
        DB_PATH: database,
        DATABASE_URL: `file:${database}`,
        CATALOG_DATABASE_URL: 'file::memory:',
        UPLOADS_PATH: path.join(scratch, 'uploads'),
        LOG_LEVEL: 'error',
        JWT_SECRET: crypto.randomUUID(),
      },
      stdout: 'pipe',
      stderr: 'pipe',
      signal: AbortSignal.timeout(15000),
    })
    const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    expect(exit, `${out}\n${err}`).toBe(0)
  }
  finally {
    await rm(scratch, { recursive: true, force: true })
  }
}, 20000)
