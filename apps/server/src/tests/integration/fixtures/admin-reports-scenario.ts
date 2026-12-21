/* eslint-disable antfu/no-top-level-await */
import assert from 'node:assert/strict'
import { AuditReportSchema, ImportReportSchema, SystemReportSchema } from '@injurka/insight-book-contracts'
import { migrate } from 'drizzle-orm/libsql/migrator'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../../../config'
import { closeDatabases, db } from '../../../db'
import { dumpLogs, importDiagnostics, users } from '../../../db/schema'
import { app } from '../../../index'
import { currentImport, observeImport, pruneImportDiagnostics, uploadImportAsset } from '../../../services/import-diagnostics'
import { storageService } from '../../../services/storage.service'

function request(
  userId: number,
  route: string,
  method = 'GET',
  body?: object,
) {
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '1m' })

  return app.handle(new Request(`http://localhost/api/admin/${route}`, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

async function admin(route: string, method = 'GET', body?: object) {
  const response = await request(
    1,
    route,
    method,
    body,
  )
  assert.ok(response.ok, `${method} ${route} returned ${response.status}`)

  return response.json()
}

try {
  assert.equal(process.env.NODE_ENV, 'test')
  await migrate(db, { migrationsFolder: new URL('../../../db/migrations', import.meta.url).pathname })
  await db.insert(users).values([
    { id: 1, username: 'admin', passwordHash: 'unused', role: 'admin' },
    {
      id: 2,
      username: 'reader',
      passwordHash: 'unused',
      role: 'user',
      tokenLimit: 25,
    },
  ])

  for (const route of ['reports/audit', 'reports/system', 'reports/imports', 'reports/attention', 'reports/ai', 'reports/retention', 'books/1/review', 'plugins/demo/versions/1/review']) {
    const response = await request(2, route)
    assert.equal(response.status, 403, route)
  }

  await db.insert(dumpLogs).values({ prefix: 'test-dump', status: 'in-progress' })
  await db.insert(importDiagnostics).values({
    id: 'test-job',
    stage: 'pages',
    storage: 'local',
    updated: Date.now(),
    saved: 32,
    total: 400,
  })
  await db.insert(importDiagnostics).values({
    id: 'failed-book',
    kind: 'book',
    format: 'epub',
    stage: 'failed',
    error: 'UNREADABLE_BOOK',
    storage: 'local',
    updated: Date.now(),
  })
  SystemReportSchema.parse(await admin('reports/system'))
  const active = ImportReportSchema.parse(await admin('reports/imports?kind=manga&status=active'))
  assert.equal(active.total, 1)
  assert.equal(active.data[0]?.saved, 32)
  assert.equal(active.data[0]?.overlapsDump, true)
  const errors = ImportReportSchema.parse(await admin('reports/imports?status=errors&id=failed-book'))
  assert.equal(errors.total, 1)
  assert.equal(errors.data[0]?.format, 'epub')
  assert.equal((await request(1, 'reports/imports?kind=unknown')).status, 400)
  const next = ImportReportSchema.parse(await admin('reports/imports?page=2'))
  assert.equal(next.total, 2)
  assert.equal(next.data.length, 0)

  const body = new FormData()
  body.append('file', new File(['broken'], 'private-plugin.zip'))
  const token = jwt.sign({ userId: 1 }, JWT_SECRET, { expiresIn: '1m' })
  const rejected = await app.handle(new Request('http://localhost/api/catalog/plugins/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body,
  }))
  assert.equal(rejected.status, 400)
  const plugins = ImportReportSchema.parse(await admin('reports/imports?kind=plugin&status=errors'))
  assert.equal(plugins.total, 1)
  assert.equal(plugins.data[0]?.stage, 'failed')
  assert(!JSON.stringify(plugins).includes('private-plugin'))

  const original = storageService.uploadFile

  try {
    storageService.uploadFile = async () => {
      throw new Error('private storage message')
    }
    await Promise.all([
      observeImport('dictionary', { total: 17 }, async () => {
        await Bun.sleep(5)
        await currentImport()?.enter('database')
      }),
      assert.rejects(observeImport('chapter', { total: 3 }, async () => {
        await currentImport()?.enter('pages')
        await uploadImportAsset(
          'private/path',
          new Uint8Array(1),
          'image/png',
          1,
        )
      })),
    ])
    const chapters = ImportReportSchema.parse(await admin('reports/imports?kind=chapter'))
    assert.equal(chapters.data[0]?.writeErrors, 1)
    assert.equal(chapters.data[0]?.errorStage, 'pages')
    assert(!JSON.stringify(chapters).includes('private'))
    const words = ImportReportSchema.parse(await admin('reports/imports?kind=dictionary'))
    assert.equal(words.data[0]?.stage, 'done')
    assert.equal(words.data[0]?.total, 17)
    assert.equal(words.data[0]?.writeErrors, null)
  }
  finally {
    storageService.uploadFile = original
  }

  await db.insert(importDiagnostics).values({
    id: 'expired',
    kind: 'book',
    stage: 'done',
    storage: 'local',
    updated: 1,
  })
  await pruneImportDiagnostics()
  assert.equal(ImportReportSchema.parse(await admin('reports/imports?id=expired')).total, 0)
  assert.equal(ImportReportSchema.parse(await admin('reports/imports?id=test-job')).total, 1)

  const email = 'reader@example.test'
  const password = 'example-password'
  await admin('users/2', 'PATCH', { role: 'admin', email, password, tokenLimit: 75 })
  const journal = AuditReportSchema.parse(await admin('reports/audit?entity=user&target=2'))
  assert.equal(journal.total, 1)
  assert.equal(journal.data[0].actor, 'admin')
  assert.deepEqual(journal.data[0].changes, [
    { field: 'role', before: 'user', after: 'admin' },
    { field: 'tokenLimit', before: '25', after: '75' },
    { field: 'passwordChanged', before: null, after: 'true' },
    { field: 'emailChanged', before: null, after: 'true' },
  ])
  assert.ok(!JSON.stringify(journal).includes(password))
  assert.ok(!JSON.stringify(journal).includes(email))

  await admin('users/2', 'PATCH', { tokenLimit: null, bookLimit: 0 })
  const limits = AuditReportSchema.parse(await admin('reports/audit?entity=user&target=2'))
  assert.deepEqual(limits.data[0].changes, [
    { field: 'bookLimit', before: '3', after: '0' },
    { field: 'tokenLimit', before: '75', after: null },
  ])

  await admin('subscription-tiers', 'POST', { id: 'demo', price: 5 })
  await admin('subscription-tiers/demo', 'PATCH', { price: 10, dailyTokenLimit: 75 })
  await admin('subscription-tiers/demo', 'DELETE')
  const tiers = AuditReportSchema.parse(await admin('reports/audit?entity=tier&target=demo'))
  assert.deepEqual(tiers.data.map(row => row.action), ['delete', 'update', 'create'])
  assert.deepEqual(tiers.data[1].changes, [
    { field: 'price', before: '5', after: '10' },
    { field: 'dailyTokenLimit', before: null, after: '75' },
  ])
}
finally {
  await closeDatabases()
}
