import { createClient } from '@libsql/client'
import { afterAll, beforeAll, expect, it, spyOn } from 'bun:test'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import * as schema from '../db/schema'
import { checkBookLimit, checkTokenLimit } from './limits.service'

const client = createClient({ url: 'file::memory:' })
const database = drizzle(client, { schema })
const mocks: { mockRestore: () => void }[] = []
const periodStart = '2026-01-02 00:00:00'

beforeAll(async () => {
  await migrate(database, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname })
  await database.insert(schema.users).values([
    {
      id: 1,
      username: 'at-book-limit',
      passwordHash: 'unused',
      tokenLimit: 100,
      usedTokens: 90,
      bookLimit: 1,
      periodStart,
    },
    {
      id: 2,
      username: 'unlimited',
      passwordHash: 'unused',
      tokenLimit: null,
      bookLimit: null,
      periodStart,
    },
    {
      id: 3,
      username: 'under-book-limit',
      passwordHash: 'unused',
      bookLimit: 1,
      periodStart,
    },
  ])
  await database.insert(schema.books).values([
    { userId: 1, title: 'Current period', filePath: 'current', createdAt: periodStart },
    { userId: 3, title: 'Previous period', filePath: 'previous', createdAt: '2026-01-01 23:59:59' },
  ])
  mocks.push(spyOn(db.query.users, 'findFirst').mockImplementation(database.query.users.findFirst.bind(database.query.users)), spyOn(db, 'select').mockImplementation(database.select.bind(database)))
})

afterAll(() => {
  for (const mock of mocks)
    mock.mockRestore()

  client.close()
})

it('allows the exact token limit and rejects an operation that would exceed it', async () => {
  await expect(checkTokenLimit(1, 10)).resolves.toBeUndefined()
  await expect(checkTokenLimit(1, 11)).rejects.toMatchObject({
    statusCode: 403,
    code: ERROR_CODES.LIMITS.TOKEN_LIMIT_EXCEEDED,
  })
  await expect(checkTokenLimit(2, 1_000_000)).resolves.toBeUndefined()
})

it('counts only the user’s books in the current subscription period', async () => {
  await expect(checkBookLimit(1)).rejects.toMatchObject({
    statusCode: 403,
    code: ERROR_CODES.LIMITS.BOOK_LIMIT_EXCEEDED,
    details: { maxBooks: 1 },
  })
  await expect(checkBookLimit(3)).resolves.toBeUndefined()
  await expect(checkBookLimit(2)).resolves.toBeUndefined()
})
