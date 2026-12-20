/* eslint-disable antfu/no-top-level-await */
import assert from 'node:assert/strict'
import { AuditReportSchema } from '@injurka/insight-book-contracts'
import { migrate } from 'drizzle-orm/libsql/migrator'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../../../config'
import { closeDatabases, db } from '../../../db'
import { users } from '../../../db/schema'
import { app } from '../../../index'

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

  for (const route of ['reports/audit', 'reports/system', 'reports/attention', 'reports/ai', 'reports/retention', 'books/1/review', 'plugins/demo/versions/1/review']) {
    const response = await request(2, route)
    assert.equal(response.status, 403, route)
  }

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
