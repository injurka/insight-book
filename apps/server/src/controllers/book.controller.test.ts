import { expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { uploadsController } from './book.controller'

it('blocks unauthenticated access to /api/uploads/books/*, dumps/*, plugins/*, and html files', async () => {
  const app = new Elysia().use(uploadsController)

  for (const blockedPath of [
    '/api/uploads/books/secret.epub',
    '/api/uploads/dumps/2026-01-01/db/insight-book.sqlite',
    '/api/uploads/plugins/demo/1.0.0/remoteEntry.js',
    '/api/uploads/covers/xss.html',
    '/api/uploads/covers/..%2Fsecret.png',
  ]) {
    const res = await app.handle(new Request(`http://localhost${blockedPath}`))
    expect(res.status).toBe(404)
  }
})
