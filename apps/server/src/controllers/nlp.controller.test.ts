import { expect, it } from 'bun:test'
import { Elysia } from 'elysia'
import { nlpController } from './nlp.controller'

it('requires auth on /api/nlp/tokenize', async () => {
  const app = new Elysia().use(nlpController)
  const res = await app.handle(new Request('http://localhost/api/nlp/tokenize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello world', language: 'en' }),
  }))

  expect(res.status).toBe(401)
})
