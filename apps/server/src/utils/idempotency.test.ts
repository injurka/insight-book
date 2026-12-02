import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { sql } from 'drizzle-orm'
import { client } from '../db'
import { withIdempotency } from './idempotency'

describe('withIdempotency', () => {
  beforeAll(async () => {
    await client.executeMultiple(`
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY);
      INSERT OR IGNORE INTO users (id) VALUES (1), (2), (7);
      CREATE TABLE idempotency_test_counter (value INTEGER NOT NULL);
    `)
    await client.executeMultiple(await Bun.file(new URL('../db/migrations/0044_idempotency_keys.sql', import.meta.url)).text())
  })

  beforeEach(async () => {
    await client.execute('DELETE FROM idempotency_keys')
  })

  it('deduplicates retried mutations with the same Idempotency-Key for the same user and endpoint', async () => {
    let executions = 0
    const execute = async () => {
      executions++

      return { id: 100 + executions, created: true }
    }

    const req1 = new Request('http://localhost/api/highlights', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'outbox-retry-key-0001' },
    })
    const req2 = new Request('http://localhost/api/highlights', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'outbox-retry-key-0001' },
    })

    const first = await withIdempotency({ userId: 7, request: req1, method: 'POST', path: '/api/highlights' }, execute)
    const second = await withIdempotency({ userId: 7, request: req2, method: 'POST', path: '/api/highlights' }, execute)

    expect(executions).toBe(1)
    expect(first).toEqual({ id: 101, created: true })
    expect(second).toEqual(first)
  })

  it('isolates idempotency keys across different users and different endpoints', async () => {
    let executions = 0
    const execute = async () => {
      executions++

      return { run: executions }
    }

    const makeReq = () => new Request('http://localhost/api/dictionary/review', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'shared-key-12345678' },
    })

    const userA = await withIdempotency({ userId: 1, request: makeReq(), method: 'POST', path: '/api/dictionary/review' }, execute)
    const userB = await withIdempotency({ userId: 2, request: makeReq(), method: 'POST', path: '/api/dictionary/review' }, execute)
    const userAOtherPath = await withIdempotency({ userId: 1, request: makeReq(), method: 'POST', path: '/api/highlights' }, execute)

    expect(executions).toBe(3)
    expect(userA).toEqual({ run: 1 })
    expect(userB).toEqual({ run: 2 })
    expect(userAOtherPath).toEqual({ run: 3 })
  })

  it('rejects malformed Idempotency-Key headers and passes through when header is omitted', async () => {
    let executions = 0
    const execute = async () => ++executions

    const noKeyReq = new Request('http://localhost/api/highlights', { method: 'POST' })
    expect(await withIdempotency({ userId: 1, request: noKeyReq, method: 'POST', path: '/api/highlights' }, execute)).toBe(1)
    expect(await withIdempotency({ userId: 1, request: noKeyReq, method: 'POST', path: '/api/highlights' }, execute)).toBe(2)

    const badKeyReq = new Request('http://localhost/api/highlights', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'bad key with spaces!' },
    })
    await expect(withIdempotency({ userId: 1, request: badKeyReq, method: 'POST', path: '/api/highlights' }, execute)).rejects.toThrow('Invalid Idempotency-Key')
  })

  it('rolls back the mutation when storing its idempotency result fails', async () => {
    await client.executeMultiple(`
      INSERT INTO idempotency_test_counter (value) VALUES (0);
      CREATE TRIGGER idempotency_test_reject BEFORE INSERT ON idempotency_keys
      BEGIN SELECT RAISE(ABORT, 'simulated key persistence failure'); END;
    `)
    const request = new Request('http://localhost/api/dictionary/review', {
      headers: { 'Idempotency-Key': 'rollback-key-0001' },
    })
    const ctx = { userId: 1, request, method: 'POST', path: '/api/dictionary/review' }
    const run = () => withIdempotency(ctx, async (tx) => {
      await tx.run(sql`UPDATE idempotency_test_counter SET value = value + 1`)

      return { success: true }
    })
    const readCount = async () => (await client.execute('SELECT value FROM idempotency_test_counter')).rows[0].value

    try {
      await expect(run()).rejects.toMatchObject({
        cause: { message: expect.stringContaining('simulated key persistence failure') },
      })
      expect(await readCount()).toBe(0)
    }
    finally {
      await client.execute('DROP TRIGGER idempotency_test_reject')
    }

    await Promise.all([run(), run()])
    await run()
    expect(await readCount()).toBe(1)
  })
})
