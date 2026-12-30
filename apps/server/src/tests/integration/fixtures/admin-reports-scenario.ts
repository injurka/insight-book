/* eslint-disable antfu/no-top-level-await */
import assert from 'node:assert/strict'
import { AuditReportSchema, AuthLoginResponseSchema, AuthMeResponseSchema, BookReviewSchema, ImportReportSchema, PublicBooksResponseSchema, SystemReportSchema } from '@injurka/insight-book-contracts'
import { migrate } from 'drizzle-orm/libsql/migrator'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../../../config'
import { client, closeDatabases, db } from '../../../db'
import { books, dumpLogs, importDiagnostics, users } from '../../../db/schema'
import { app } from '../../../index'
import { hasActiveImport } from '../../../services/dump-priority'
import { currentImport, observeImport, pruneImportDiagnostics, uploadImportAsset } from '../../../services/import-diagnostics'
import { storageContext } from '../../../services/s3-diagnostics'
import { S3Service } from '../../../services/s3.service'
import { storageService } from '../../../services/storage.service'
import { subscriptionTierService } from '../../../services/subscription-tier.service'

function apiRequest(
  userId: number,
  route: string,
  method = 'GET',
  body?: object,
) {
  const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: '1m' })

  return app.handle(new Request(`http://localhost/api/${route}`, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

function request(
  userId: number,
  route: string,
  method = 'GET',
  body?: object,
) {
  return apiRequest(
    userId,
    `admin/${route}`,
    method,
    body,
  )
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

async function bookModeration() {
  const [book] = await db.insert(books).values({ userId: 2, title: 'Private', filePath: 'book' }).returning()
  const path = `books/${book.id}`
  const review = async () => BookReviewSchema.parse(await admin(`${path}/review`))
  const decide = (body: object) => request(
    1,
    `${path}/public-status`,
    'PATCH',
    body,
  )
  const edit = (body: object) => apiRequest(
    2,
    path,
    'PATCH',
    body,
  )
  const catalog = async () => PublicBooksResponseSchema.parse(await (await apiRequest(1, 'books/public')).json())
  const journal = async () => AuditReportSchema.parse(await admin(`reports/audit?entity=book&target=${book.id}`))

  assert.equal((await edit({ publicStatus: 'pending' })).status, 200)
  const first = await review()
  const approval = { status: 'approved', revision: first.revision }
  const forbidden = await request(
    2,
    `${path}/public-status`,
    'PATCH',
    approval,
  )
  assert.equal(forbidden.status, 403)
  assert.equal((await edit({ publicStatus: 'private' })).status, 200)
  const withdrawn = await decide(approval)
  assert.equal(withdrawn.status, 409)
  assert.equal((await withdrawn.json()).code, 'BOOK_REVIEW_CHANGED')
  assert.equal((await edit({ title: 'Updated', publicStatus: 'pending', isFavorite: true })).status, 200)
  assert.equal((await request(1, `${path}/review`)).status, 404)
  assert.equal((await catalog()).total, 0)
  assert.equal((await edit({ publicStatus: 'pending' })).status, 200)
  assert.equal((await decide(approval)).status, 409)
  assert.equal((await decide({ status: 'approved' })).status, 400)
  const second = await review()
  assert.equal((await edit({ title: 'New title' })).status, 200)
  assert.equal((await decide({ status: 'approved', revision: second.revision })).status, 409)
  const prior = await review()
  const stats = await apiRequest(
    2,
    `${path}/stats`,
    'PATCH',
    { description: 'Revised' },
  )
  assert.equal(stats.status, 200)
  assert.equal((await decide({ status: 'approved', revision: prior.revision })).status, 409)
  assert.equal((await journal()).total, 0)
  const current = await review()
  assert.equal(current.title, 'New title')
  assert.equal(current.description.ru, 'Revised')
  assert.equal((await edit({ currentPage: 2 })).status, 200)
  const fresh = { status: 'approved', revision: current.revision }
  await client.execute('CREATE TRIGGER fail_audit BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, \'audit failed\'); END')
  assert.equal((await decide(fresh)).status, 500)
  await client.execute('DROP TRIGGER fail_audit')
  assert.equal((await catalog()).total, 0)
  assert.equal((await journal()).total, 0)
  assert.equal((await decide(fresh)).status, 200)

  for (const [action, method, data] of [
    ['stats', 'PATCH', { description: 'Unreviewed' }],
    ['analyze-vocabulary', 'POST', {}],
    ['analyze-book', 'POST', {}],
  ] as const) {
    const response = await apiRequest(
      2,
      `${path}/${action}`,
      method,
      data,
    )
    assert.equal(response.status, 403, action)
  }

  for (const change of [
    { title: 'Unreviewed' },
    { author: 'Another author' },
    { language: 'ja' },
    { series: 'Other series' },
    { seriesNumber: 2 },
    { createdAt: '2025-01-01' },
    { textDirection: 'rtl' },
  ]) {
    assert.equal((await edit(change)).status, 403)
  }

  const personal = { currentPage: 3, status: 'have-read', isFavorite: true, collection: 'My books' }
  assert.equal((await edit(personal)).status, 200)
  const info = await (await apiRequest(2, `${path}/info`)).json()

  for (const [field, value] of Object.entries(personal))
    assert.equal(info[field], value)

  assert.deepEqual(await review(), { ...current, publicStatus: 'public', revision: current.revision + 1 })
  assert.equal((await edit({ publicStatus: 'private' })).status, 403)
  assert.equal((await decide(fresh)).status, 409)
  assert.equal((await catalog()).total, 1)
  assert.equal((await journal()).total, 1)
  const published = await review()
  assert.equal((await decide({ status: 'rejected', revision: published.revision, reason: 'Remove' })).status, 200)
  assert.equal((await catalog()).total, 0)
  assert.equal((await edit({ author: 'Updated after unpublishing' })).status, 200)
  assert.deepEqual((await journal()).data.map(row => row.action), ['rejected', 'approved'])
}

async function bookEdits() {
  const [book] = await db.insert(books).values({ userId: 2, title: 'Original', filePath: 'test' }).returning()
  const path = `books/${book.id}`
  const patch = (body: object, suffix = '') => apiRequest(
    2,
    path + suffix,
    'PATCH',
    body,
  )
  const read = () => db.query.books.findFirst({ where: (b, { eq }) => eq(b.id, book.id) })
  const stranger = await apiRequest(
    1,
    path,
    'PATCH',
    { title: 'Not mine', isFavorite: true },
  )
  assert.equal(stranger.status, 404)
  await client.execute('CREATE TRIGGER fail_progress BEFORE INSERT ON reading_progress BEGIN SELECT RAISE(ABORT, \'progress failed\'); END')
  assert.equal((await patch({ title: 'Partial', language: 'ja', isFavorite: true })).status, 500)
  await client.execute('DROP TRIGGER fail_progress')
  assert.equal((await read())?.title, 'Original')
  assert.equal((await read())?.language, 'en')
  assert.equal((await read())?.reviewRevision, book.reviewRevision)
  assert.equal((await patch({ title: 'Saved', language: 'zh', isFavorite: true })).status, 200)
  const stale = await patch({ title: 'Stale', isFavorite: false, expected: { title: 'Original' } })
  assert.equal(stale.status, 409)
  assert.equal((await read())?.title, 'Saved')
  assert.equal((await patch({ title: 'Unrelated', status: 'have-read', expected: { status: 'to-read' } })).status, 409)
  assert.equal((await read())?.title, 'Saved')
  const rename = { title: 'New', expected: { title: 'Saved' } }
  assert.equal((await patch(rename)).status, 200)
  assert.equal((await patch(rename)).status, 200)
  assert.equal((await read())?.title, 'New')
  assert.equal((await db.query.readingProgress.findFirst({ where: (p, { eq }) => eq(p.bookId, book.id) }))?.isFavorite, true)
  assert.equal((await patch({ description: 'Keep', difficulty: 'B1', tags: ['old'] }, '/stats')).status, 200)
  assert.equal((await patch({}, '/stats')).status, 400)
  const result = await patch({ tags: ['new'] }, '/stats')
  const { stats } = await result.json()
  assert.equal(stats.description, 'Keep')
  assert.equal(stats.difficulty, 'B1')
  assert.deepEqual(stats.tags, ['new'])
  const clear = await patch({ description: '', tags: [] }, '/stats')
  const cleared = await clear.json()
  assert.equal(cleared.stats.description, '')
  assert.equal(cleared.stats.difficulty, 'B1')
  assert.deepEqual(cleared.stats.tags, [])

  const statsPatch = (data: object) => patch(data, '/stats')
  const first = { descriptionByLang: { ru: 'Описание', en: 'One' }, expected: { descriptionByLang: { ru: '', en: '' } } }
  assert.equal((await statsPatch(first)).status, 200)
  assert.equal((await statsPatch({ tags: ['survives'], expected: { tags: [] } })).status, 200)
  const second = { descriptionByLang: { en: 'Two' }, expected: { descriptionByLang: { en: 'One' } } }
  assert.equal((await statsPatch(second)).status, 200)
  assert.equal((await statsPatch(second)).status, 200)
  assert.equal((await statsPatch({ ...first, descriptionByLang: { en: 'Stale' }, tags: [] })).status, 409)
  assert.equal((await statsPatch({ tags: ['lost'], expected: { tags: [] } })).status, 409)
  assert.equal((await statsPatch({ difficulty: 'B2', expected: { difficulty: 'B3' } })).status, 409)
  const third = await statsPatch({ descriptionByLang: { ru: 'Два' }, expected: { descriptionByLang: { ru: 'Описание' } } })
  assert.equal(third.status, 200)
  const merged = (await third.json()).stats
  assert.deepEqual(merged.tags, ['survives'])
  assert.equal(merged.difficulty, 'B1')
  assert.deepEqual(JSON.parse(merged.description), { ru: 'Два', en: 'Two', zh: '' })
  assert.equal((await statsPatch({ description: 'A', descriptionByLang: { en: 'B' } })).status, 400)
  assert.equal((await statsPatch({ totalWords: 42 })).status, 400)
  assert.equal((await patch({ title: '  ' })).status, 400)

  for (const title of ['', 'X'.repeat(501)]) {
    const [legacy] = await db.insert(books).values({ title, userId: 2, filePath: 'legacy', author: 'A'.repeat(501) }).returning()
    const fixed = await apiRequest(
      2,
      `books/${legacy.id}`,
      'PATCH',
      { title: 'Fixed', author: 'Writer', expected: { title, author: legacy.author } },
    )
    assert.equal(fixed.status, 200)
  }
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

  await bookModeration()
  await bookEdits()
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
  assert.equal(await hasActiveImport(), true)
  const stale = ImportReportSchema.parse(await admin('reports/imports?kind=manga'))
  assert.equal(stale.data[0]?.overlapsDump, false)
  await db.insert(dumpLogs).values({ prefix: 'active', createdAt: new Date(Date.now() - 60_000).toISOString(), heartbeat: Date.now() })
  let puts = 0
  const endpoint = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (request.method === 'PUT')
        return new Response(null, { status: ++puts === 1 ? 503 : 200 })

      return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })
    },
  })

  try {
    const s3 = new S3Service({
      bucket: 'local',
      region: 'us-east-1',
      endpoint: endpoint.url.href,
      accessKey: 'test',
      secretKey: 'test',
    })
    await storageContext.run({ jobId: 'test-job', page: 17 }, () => s3.uploadFile('private-name', new Uint8Array(31)))
    await assert.rejects(s3.getFile('another-private-name'))

    for (let i = 0; i < 100 && (await db.query.s3Events.findMany()).length < 2; i++)
      await Bun.sleep(10)

    const report = SystemReportSchema.parse(await admin('reports/system'))
    assert.equal(report.s3Events.length, 2)
    const put = report.s3Events.find(event => event.operation === 'PutObject')
    assert.equal(put?.attempts, 2)
    assert.equal(put?.bytes, 31)
    assert.equal(put?.status, 200)
    assert.equal(put?.page, 17)
    assert.equal(put?.jobId, 'test-job')
    assert.ok(typeof put?.retryDelayMs === 'number')
    const get = report.s3Events.find(event => event.operation === 'GetObject')
    assert.equal(get?.status, 403)
    assert.equal(get?.jobId, null)
    assert.equal(JSON.stringify(report).includes('private-name'), false)
  }
  finally {
    endpoint.stop(true)
  }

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

  await subscriptionTierService.seedIfEmpty()
  await admin('subscription-tiers', 'POST', { id: 'demo', price: 5 })
  await admin('subscription-tiers/demo', 'PATCH', { price: 10, dailyTokenLimit: 75 })
  await admin('users/2', 'PATCH', { subscriptionTier: 'demo', bookLimit: 12 })
  assert.equal((await request(1, 'subscription-tiers/demo', 'DELETE')).status, 400)
  const login = await apiRequest(
    2,
    'auth/login',
    'POST',
    { login: 'reader', password },
  )
  assert.equal(login.status, 200)
  assert.equal(AuthLoginResponseSchema.parse(await login.json()).user.subscriptionTier, 'demo')
  const invalid = await request(
    1,
    'users/2',
    'PATCH',
    { subscriptionTier: 'missing', bookLimit: 1 },
  )
  assert.equal(invalid.status, 404)
  const profile = AuthMeResponseSchema.parse(await (await apiRequest(2, 'auth/me')).json())
  assert.equal(profile.user?.subscriptionTier, 'demo')
  assert.equal(profile.user?.bookLimit, 12)
  await admin('users/2', 'PATCH', { subscriptionTier: 'free' })
  await admin('subscription-tiers/demo', 'DELETE')
  const removed = await request(
    1,
    'users',
    'POST',
    { username: 'other', password, subscriptionTier: 'demo' },
  )
  assert.equal(removed.status, 404)
  const tiers = AuditReportSchema.parse(await admin('reports/audit?entity=tier&target=demo'))
  assert.deepEqual(tiers.data.map(row => row.action), ['delete', 'update', 'create'])
  assert.deepEqual(tiers.data[1].changes, [
    { field: 'price', before: '5', after: '10' },
    { field: 'dailyTokenLimit', before: null, after: '75' },
  ])
}
catch (error) {
  process.exitCode = 1
  throw error
}
finally {
  await closeDatabases()
}
