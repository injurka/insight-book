import { createClient } from '@libsql/client'
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import * as schema from '../db/schema'
import { compressData } from '../utils/compression'
import { hashSentence } from '../utils/helpers'
import { readWordAnalysisRevision } from '../utils/word-analysis-revision'
import { WordAnalysisFeedbackService } from './word-analysis-feedback.service'

const client = createClient({ url: 'file::memory:' })
const database = drizzle(client, { schema })
const service = new WordAnalysisFeedbackService(database)

beforeAll(async () => {
  await client.executeMultiple(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id INTEGER PRIMARY KEY);
    INSERT INTO users VALUES (1), (2);
    CREATE TABLE llm_cache (
      hasTranslation INTEGER,
      sentenceHash TEXT PRIMARY KEY, language TEXT NOT NULL, sentence TEXT NOT NULL,
      analysis BLOB NOT NULL, targetLanguage TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
  await client.executeMultiple(await Bun.file(new URL('../db/migrations/0045_word_analysis_feedback.sql', import.meta.url)).text())
  await client.executeMultiple(await Bun.file(new URL('../db/migrations/0046_word_analysis_feedback_reason.sql', import.meta.url)).text())
})

afterAll(() => client.close())

it('keeps votes scoped to each user and exact shared analysis while preserving the previous version', async () => {
  const word = '最后'
  const language = 'zh'
  const targetLanguage = 'ru'
  const cacheKey = hashSentence(word, language, targetLanguage)
  const original = compressData(JSON.stringify({ translation: 'последний', transcription: 'zuìhòu' }))
  const replacement = compressData(JSON.stringify({ transcription: 'zuìhòu', translation: 'наконец' }))
  const target = { word, language, targetLanguage, revision: readWordAnalysisRevision(original)!.revision }
  const next = { ...target, revision: readWordAnalysisRevision(replacement)!.revision }

  await database.insert(schema.llmCache).values({
    sentenceHash: cacheKey,
    sentence: word,
    language,
    targetLanguage,
    analysis: original,
  })

  expect(await service.setVote(1, next, 'down')).toEqual({ available: false })
  expect(await service.setVote(1, { ...target, targetLanguage: 'en' }, 'down')).toEqual({ available: false })
  expect(await service.getVote(1, target)).toEqual({ available: true, vote: null })
  expect(await service.setVote(1, target, 'up')).toEqual({ available: true, vote: 'up' })
  expect(await service.list()).toMatchObject({
    total: 0,
    overview: { revisions: 1, upvotes: 1, downvotes: 0 },
  })
  expect(await service.list({ filter: 'positive', search: ' 最 ' })).toMatchObject({
    total: 1,
    data: [{
      word,
      upvotes: 1,
      downvotes: 0,
      lastDownvoteAt: null,
      lastVoteAt: expect.any(String),
    }],
  })
  expect(await service.list({ filter: 'all', search: '%' })).toMatchObject({ total: 0, data: [] })
  expect(await service.getVote(2, target)).toEqual({ available: true, vote: null })
  expect(await service.setVote(2, target, 'up')).toEqual({ available: true, vote: 'up' })
  expect(await service.setVote(1, target, 'down')).toEqual({ available: true, vote: 'down' })
  expect(await service.setReason(2, target, 'pronunciation')).toEqual({ available: true, vote: 'up' })
  expect(await service.setReason(1, target, 'meaning')).toEqual({ available: true, vote: 'down', reason: 'meaning' })
  expect(await service.setVote(1, target, 'down')).toEqual({ available: true, vote: 'down', reason: 'meaning' })
  const before = await service.list()
  expect(before.total).toBe(1)
  expect(before.overview).toEqual({
    revisions: 1,
    upvotes: 1,
    downvotes: 1,
    reasons: { meaning: 1, pronunciation: 0, explanation: 0 },
  })
  expect(before.data).toMatchObject([{
    cacheKey,
    revision: target.revision,
    current: true,
    upvotes: 1,
    downvotes: 1,
    reasons: { meaning: 1, pronunciation: 0, explanation: 0 },
  }])

  await database.update(schema.llmCache).set({ analysis: replacement }).where(eq(schema.llmCache.sentenceHash, cacheKey))
  expect(await service.getVote(1, next)).toEqual({ available: true, vote: null })
  expect(await service.getVote(1, target)).toEqual({ available: true, vote: 'down', reason: 'meaning' })
  expect((await service.list()).data).toMatchObject([{ current: false, downvotes: 1 }])
  expect(await service.list({ scope: 'current', filter: 'all' })).toMatchObject({
    total: 0,
    data: [],
    overview: { revisions: 0, upvotes: 0, downvotes: 0 },
  })
  expect(await service.list({ scope: 'history', filter: 'reported', limit: 1 })).toMatchObject({
    total: 1,
    data: [{ revision: target.revision, current: false, downvotes: 1 }],
    overview: { revisions: 1, upvotes: 1, downvotes: 1 },
  })
  expect(await service.getAnalysis(cacheKey, target.revision)).toMatchObject({ translation: 'последний' })

  expect(await service.setVote(2, next, 'down')).toEqual({ available: true, vote: 'down' })
  expect(await service.setReason(2, next, 'pronunciation')).toMatchObject({ reason: 'pronunciation' })
  expect(await service.setReason(2, next, null)).toEqual({ available: true, vote: 'down' })
  expect(await service.setReason(2, next, 'explanation')).toMatchObject({ reason: 'explanation' })
  expect(await service.list({ filter: 'positive' })).toMatchObject({
    total: 0,
    overview: {
      revisions: 2,
      upvotes: 1,
      downvotes: 2,
      reasons: { meaning: 1, pronunciation: 0, explanation: 1 },
    },
  })
  expect((await service.list({ filter: 'all', sort: 'upvotes', limit: 1 })).data[0]?.revision).toBe(target.revision)
  const firstPage = await service.list({ page: 1, limit: 1 })
  const secondPage = await service.list({ page: 2, limit: 1 })
  expect(secondPage).toMatchObject({ total: 2, limit: 1, page: 2 })
  expect(new Set([firstPage.data[0]?.revision, secondPage.data[0]?.revision])).toEqual(new Set([target.revision, next.revision]))
  await database.delete(schema.llmCache).where(eq(schema.llmCache.sentenceHash, cacheKey))
  expect((await service.list()).data).toMatchObject([{ current: false }, { current: false }])
  expect(await service.setVote(1, target, 'up')).toEqual({ available: true, vote: 'up' })
  expect(await service.setReason(1, target, 'pronunciation')).toEqual({ available: true, vote: 'up' })
  expect(await service.setVote(1, target, null)).toEqual({ available: true, vote: null })
  expect(await service.setReason(1, target, 'pronunciation')).toEqual({ available: true, vote: null })
  expect(await service.getVote(2, target)).toEqual({ available: true, vote: 'up' })
  expect((await service.list()).data).toMatchObject([{ revision: next.revision, downvotes: 1 }])
  expect(await service.list({ filter: 'all' })).toMatchObject({
    total: 2,
    overview: { revisions: 2, upvotes: 1, downvotes: 1 },
  })
  await service.setVote(2, target, null)
  expect(await service.list({ filter: 'all' })).toMatchObject({
    total: 1,
    overview: {
      revisions: 1,
      upvotes: 0,
      downvotes: 1,
      reasons: { meaning: 0, pronunciation: 0, explanation: 1 },
    },
  })
})
