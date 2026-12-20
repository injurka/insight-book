import { describe, expect, it, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import { JWT_SECRET } from '../config'
import { highlightService } from '../services/highlight.service'
import { highlightRouter } from './highlight.controller'

const payload = {
  bookId: 6,
  text: '“It’s said he betrayed a god.”',
  color: '#c4b5fd',
  pageNum: 8,
  chapter: 'Prologue',
  translation: 'Говорят, он предал бога.',
  note: null,
  analysisData: {
    transcription: 'ɪts sɛd hi bɪˈtreɪd ə ɡɒd',
    translation: 'Говорят, он предал бога.',
    grammarRules: [{
      pattern: 'It is said that...',
      explanation: 'Безличная конструкция для передачи общеизвестных фактов.',
      example: 'It is said that he is rich.',
    }],
    vocabulary: [{
      word: 'betray',
      transcription: 'bɪˈtreɪd',
      meaning: 'предавать',
      usageInContext: 'Нарушить верность.',
    }],
  },
}
const userId = 991
const highlight = {
  ...payload,
  mangaAnchor: null,
  id: 1,
  userId,
  createdAt: '2026-12-02T00:00:00.000Z',
}

describe('Highlight Router', () => {
  it('requires authentication to create a highlight', async () => {
    const app = new Elysia().use(highlightRouter)
    const response = await app.handle(new Request('http://localhost/api/highlights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }))

    expect(response.status).toBe(401)
  })

  it('passes explicit null notes from authenticated create and update requests to the service', async () => {
    const create = spyOn(highlightService, 'createHighlight').mockResolvedValue(highlight)
    const update = spyOn(highlightService, 'updateHighlight').mockResolvedValue(highlight)
    const app = new Elysia().use(highlightRouter)
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${jwt.sign({ userId }, JWT_SECRET)}`,
    }

    try {
      const created = await app.handle(new Request('http://localhost/api/highlights', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }))
      expect(created.status).toBe(200)
      expect(create.mock.calls[0]?.[0]).toBe(userId)
      expect(create.mock.calls[0]?.[1]).toMatchObject({ note: null, analysisData: payload.analysisData })

      const updated = await app.handle(new Request('http://localhost/api/highlights/1', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ note: null, color: 'blue' }),
      }))
      expect(updated.status).toBe(200)
      expect(update).toHaveBeenCalledWith(1, userId, { note: null, color: 'blue' })
    }
    finally {
      create.mockRestore()
      update.mockRestore()
    }
  })
})
