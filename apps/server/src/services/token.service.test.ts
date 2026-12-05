import { createClient } from '@libsql/client'
import { afterAll, beforeAll, expect, it, setSystemTime, spyOn } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { db } from '../db'
import * as schema from '../db/schema'
import { trackTokenUsage } from './token.service'

const client = createClient({ url: 'file::memory:' })
const database = drizzle(client, { schema })
const mocks: { mockRestore: () => void }[] = []

beforeAll(async () => {
  await migrate(database, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname })
  await database.insert(schema.users).values([
    { id: 1, username: 'token-usage', passwordHash: 'unused' },
    { id: 2, username: 'audio-usage', passwordHash: 'unused' },
  ])
  mocks.push(spyOn(db, 'batch').mockImplementation(database.batch.bind(database)), spyOn(db, 'insert').mockImplementation(database.insert.bind(database)), spyOn(db, 'update').mockImplementation(database.update.bind(database)))
})

afterAll(() => {
  for (const mock of mocks)
    mock.mockRestore()

  client.close()
})

it('aggregates calls per UTC day and preserves each log and the user’s token total', async () => {
  setSystemTime(new Date('2026-01-02T00:00:00Z'))

  try {
    await trackTokenUsage(
      1,
      'analysis',
      'fixture-model',
      10,
      4,
    )
    await trackTokenUsage(
      1,
      'analysis',
      'fixture-model',
      3,
      3,
    )

    setSystemTime(new Date('2026-01-03T00:00:00Z'))
    await trackTokenUsage(
      1,
      'analysis',
      'fixture-model',
      1,
      0,
    )
  }
  finally {
    setSystemTime()
  }

  const total = await database.query.users.findFirst({ where: eq(schema.users.id, 1) })
  expect(total?.usedTokens).toBe(21)
  const daily = await database.select().from(schema.tokenUsage).where(eq(schema.tokenUsage.userId, 1)).orderBy(schema.tokenUsage.date)
  expect(daily).toMatchObject([
    { date: '2026-01-02', inputTokens: 13, outputTokens: 7 },
    { date: '2026-01-03', inputTokens: 1, outputTokens: 0 },
  ])
  expect(await database.select().from(schema.llmLogs).where(eq(schema.llmLogs.userId, 1))).toHaveLength(3)
})

it('accounts for rounded audio duration even when the provider returns no tokens', async () => {
  await trackTokenUsage(
    2,
    'tts',
    'fixture-model',
    0,
    0,
  )
  await trackTokenUsage(
    2,
    'tts',
    'fixture-model',
    0,
    0,
    undefined,
    undefined,
    { outputAudioSeconds: 3.456 },
  )

  expect(await database.select().from(schema.tokenUsage).where(eq(schema.tokenUsage.userId, 2))).toMatchObject([
    { inputTokens: 0, outputTokens: 0, audioOutputSeconds: 3.46 },
  ])
  expect(await database.select().from(schema.llmLogs).where(eq(schema.llmLogs.userId, 2))).toMatchObject([
    { audioInputSeconds: null, audioOutputSeconds: 3.46 },
  ])
  const total = await database.query.users.findFirst({ where: eq(schema.users.id, 2) })
  expect(total?.usedTokens).toBe(0)
})
