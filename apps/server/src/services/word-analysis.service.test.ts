import type { BatchAnalysisRequest, BatchAnalysisResponse, LlmAnalysis, LlmConfig, ModelMessage } from '../types'
import { createClient } from '@libsql/client'
import { afterAll, beforeAll, expect, it, spyOn } from 'bun:test'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../config'
import { ROLES } from '../constants/roles'
import { bookController } from '../controllers/book.controller'
import { llmController } from '../controllers/llm.controller'
import { db } from '../db'
import * as schema from '../db/schema'
import { bookRepository } from '../repositories/book.repository'
import { compressData } from '../utils/compression'
import { hashSentence } from '../utils/helpers'
import * as llmApi from '../utils/llm-api'
import * as limits from './limits.service'
import { analyzeBatch, analyzeSentence, generateWordAutoFill } from './word-analysis.service'

const cacheClient = createClient({ url: 'file::memory:' })
const cacheDb = drizzle(cacheClient, { schema })

beforeAll(async () => {
  await migrate(cacheDb, { migrationsFolder: new URL('../db/migrations', import.meta.url).pathname })
  await cacheDb.insert(schema.users).values([
    { id: 1, username: 'admin', passwordHash: 'test', role: ROLES.ADMIN },
    { id: 2, username: 'reader', passwordHash: 'test', role: ROLES.USER },
  ])
})
afterAll(() => cacheClient.close())

function mockAnalysisResponse(getResponse: () => unknown) {
  return spyOn(llmApi, 'callLlmJsonWithRetry').mockImplementation(async <T>(
    _model: string,
    _messages: ModelMessage[],
    _temperature: number,
    _signal: AbortSignal,
    _config: LlmConfig,
    parse?: (text: string) => T,
  ) => {
    if (!parse)
      throw new Error('Expected a parser')

    const text = JSON.stringify(getResponse())

    return { parsed: parse(text), text, usage: { promptTokens: 0, completionTokens: 0 } }
  })
}

it('isolates concurrent autofill by user and model while deduplicating identical requests', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const limit = spyOn(limits, 'checkTokenLimit').mockImplementation(async () => gate)
  const api = spyOn(llmApi, 'callLlmJsonWithRetry').mockImplementation(async <T>(
    model: string,
    _messages: ModelMessage[],
    _temperature: number,
    _signal: AbortSignal,
    _config: LlmConfig,
    parse?: (text: string) => T,
  ) => {
    if (!parse)
      throw new Error('Expected a parser')

    const text = JSON.stringify({ translation: model, difficulty: 'A1' })

    return { parsed: parse(text), text, usage: { promptTokens: 0, completionTokens: 0 } }
  })

  try {
    const config = { url: 'https://example.invalid', model: 'model-a' }
    const first = generateWordAutoFill(
      1,
      'word',
      'en',
      'ru',
      config,
    )
    const duplicate = generateWordAutoFill(
      1,
      'word',
      'en',
      'ru',
      config,
    )
    const otherUser = generateWordAutoFill(
      2,
      'word',
      'en',
      'ru',
      config,
    )
    const otherModel = generateWordAutoFill(
      1,
      'word',
      'en',
      'ru',
      { ...config, model: 'model-b' },
    )
    expect(limit).toHaveBeenCalledTimes(3)
    release()
    const results = await Promise.all([first, duplicate, otherUser, otherModel])
    expect(api).toHaveBeenCalledTimes(3)
    expect(results.map(result => result.translation)).toEqual(['model-a', 'model-a', 'model-a', 'model-b'])
  }
  finally {
    release()
    limit.mockRestore()
    api.mockRestore()
  }
})

it('refreshes a cached sentence with multiple rules and retains the old result when regeneration is invalid', async () => {
  const sentence = '从晚上十点到早上五点，我一刻都不能停。'
  const hash = hashSentence(sentence, 'zh', 'ru')
  const old: LlmAnalysis = {
    transcription: '',
    translation: 'Старый перевод',
    grammarRules: [{ pattern: '一…就…', explanation: 'Последовательность действий.', example: '一刻都不能停' }],
    vocabulary: [],
  }
  const fresh: LlmAnalysis = {
    ...old,
    translation: 'С десяти вечера до пяти утра я не могу остановиться ни на мгновение.',
    grammarRules: [
      { pattern: '从…到…', explanation: 'Границы интервала.', example: '从晚上十点到早上五点' },
      { pattern: '一…都…不', explanation: 'Усиленное отрицание.', example: '一刻都不能停' },
    ],
  }
  const config = { url: 'https://example.invalid', model: 'model-a' }
  let response = { ...fresh, grammarRules: [{ ...fresh.grammarRules[0]!, example: '从三点到五点' }] }
  const limit = spyOn(limits, 'checkTokenLimit').mockResolvedValue(undefined)
  const api = mockAnalysisResponse(() => response)
  const findCache = spyOn(db.query.llmCache, 'findFirst').mockImplementation(cacheDb.query.llmCache.findFirst.bind(cacheDb.query.llmCache))
  const findUser = spyOn(db.query.users, 'findFirst').mockImplementation(cacheDb.query.users.findFirst.bind(cacheDb.query.users))
  const insert = spyOn(db, 'insert').mockImplementation(cacheDb.insert.bind(cacheDb))
  const analyze = (refresh = false, userId = 1) => analyzeSentence(
    userId,
    0,
    sentence,
    'zh',
    'ru',
    config,
    undefined,
    'sentence',
    refresh,
  )

  try {
    await cacheDb.insert(schema.llmCache).values({
      sentenceHash: hash,
      sentence,
      language: 'zh',
      targetLanguage: 'ru',
      analysis: compressData(JSON.stringify(old)),
    })

    await expect(analyze(false, 2)).resolves.toEqual(old)
    await expect(analyze(true, 2)).rejects.toMatchObject({ statusCode: 403 })
    expect(api).not.toHaveBeenCalled()
    await expect(analyze(true)).rejects.toThrow()
    await expect(analyze()).resolves.toEqual(old)

    response = fresh
    await expect(analyze(true)).resolves.toEqual(fresh)
    expect(api.mock.calls[1]?.[1][0]?.content).toContain('clause by clause')
    await expect(analyze()).resolves.toEqual(fresh)
    expect(api).toHaveBeenCalledTimes(2)
  }
  finally {
    limit.mockRestore()
    api.mockRestore()
    findCache.mockRestore()
    findUser.mockRestore()
    insert.mockRestore()
  }
})

it('denies a reader direct refresh requests through both analysis endpoints', async () => {
  const findUser = spyOn(db.query.users, 'findFirst').mockImplementation(cacheDb.query.users.findFirst.bind(cacheDb.query.users))
  const bookAccess = spyOn(bookRepository, 'getBookUserIdAndPublic').mockResolvedValue({ id: 1, userId: 2, isPublic: false })
  const api = mockAnalysisResponse(() => ({}))
  const app = new Elysia().use(bookController).use(llmController)
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${jwt.sign({ userId: 2 }, JWT_SECRET)}`,
  }
  const body = JSON.stringify({ sentence: 'We started early.', language: 'en', refresh: true })

  try {
    for (const route of ['/api/books/1/analyze', '/api/llm/analyze']) {
      const response = await app.handle(new Request(`http://localhost${route}`, { method: 'POST', headers, body }))
      expect(response.status).toBe(403)
    }

    expect(bookAccess).toHaveBeenCalledWith(1)
    expect(api).not.toHaveBeenCalled()
  }
  finally {
    findUser.mockRestore()
    bookAccess.mockRestore()
    api.mockRestore()
  }
})

it('tells the batch model which inputs are sentences and which are words', async () => {
  const items: BatchAnalysisRequest[] = [
    { id: 'sentence', sentence: 'We started early and finished before noon.' },
    { id: 'word', sentence: 'finished', type: 'word' },
  ]
  const results: BatchAnalysisResponse[] = items.map(({ id }) => ({
    id,
    analysis: { transcription: '', translation: id, grammarRules: [], vocabulary: [] },
  }))
  const limit = spyOn(limits, 'checkTokenLimit').mockResolvedValue(undefined)
  const api = mockAnalysisResponse(() => results)
  const findCache = spyOn(db.query.llmCache, 'findMany').mockImplementation(cacheDb.query.llmCache.findMany.bind(cacheDb.query.llmCache))

  try {
    const config = { url: 'https://example.invalid', model: 'model-a', isCustom: true }

    await expect(analyzeBatch(
      1,
      0,
      items,
      'en',
      'ru',
      config,
    )).resolves.toEqual(results)
    const messages = api.mock.calls[0]?.[1]
    const payload = messages?.[1]?.content

    expect(messages?.[0]?.content).toContain('clause by clause')
    expect(typeof payload === 'string' && JSON.parse(payload)).toEqual([
      { id: 'sentence', type: 'sentence', text: items[0]!.sentence },
      { id: 'word', type: 'word', text: items[1]!.sentence },
    ])
  }
  finally {
    limit.mockRestore()
    api.mockRestore()
    findCache.mockRestore()
  }
})
