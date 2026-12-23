import { expect, it, spyOn } from 'bun:test'
import { Elysia } from 'elysia'
import jwt from 'jsonwebtoken'
import sharp from 'sharp'
import { JWT_SECRET } from '../config'
import { bookController } from '../controllers/book.controller'
import { dictionaryController } from '../controllers/dictionary.controller'
import { llmController } from '../controllers/llm.controller'
import { bookRepository } from '../repositories/book.repository'
import { storageService } from '../services/storage.service'
import { resumeDeviceText, runText } from './device-text'

const app = new Elysia().use(llmController).use(dictionaryController).use(bookController)
function post(path: string, data: object) {
  return app.handle(new Request(`http://localhost/api/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${jwt.sign({ userId: 31 }, JWT_SECRET)}`,
      'X-Custom-Llm-Url': 'insight-device://v1',
      'X-Custom-Llm-Model': 'gpt-6.1-terra',
    },
    body: JSON.stringify(data),
  }))
}

it('keeps prompts scoped, consumes tickets once and resumes JSON repair', async () => {
  const first = await post('llm/generate', { prompt: 'Translate', json: true })
  expect(first.status).toBe(200)
  const { deviceTurn, messages } = await first.json()
  expect(messages).toEqual([{ role: 'user', content: 'Translate' }])
  expect(() => resumeDeviceText(999, deviceTurn, 'bad')).toThrow()
  const repaired = await post('llm/device-result', { ticket: deviceTurn, text: 'not json' })
  const second = await repaired.json()
  expect(second.messages[1].role).toBe('assistant')
  expect(second.deviceTurn).not.toBe(deviceTurn)
  expect((await post('llm/device-result', { ticket: deviceTurn, text: 'bad' })).status).toBe(404)
  const result = await post('llm/device-result', { ticket: second.deviceTurn, text: '{"answer":"ok"}' })
  expect(await result.json()).toMatchObject({ success: true, data: { answer: 'ok' } })
})

it('generates dictionary examples through the device and accepts cancellation', async () => {
  const first = await post('dictionary/generate-examples', { word: '书', language: 'zh' })
  const { deviceTurn, messages } = await first.json()
  expect(messages[1].content).toContain('书')
  const result = await post('llm/device-result', { ticket: deviceTurn, text: null })
  expect(await result.json()).toEqual({ cancelled: true })
  expect(() => resumeDeviceText(31, deviceTurn, 'late')).toThrow()
})

it('returns normal results directly when generation is unnecessary', async () => {
  const request = new Request('http://localhost', {
    headers: {
      'X-Custom-Llm-Url': 'insight-device://v1',
      'X-Custom-Llm-Model': 'gpt-6.1-terra',
    },
  })
  expect(await runText(request, 31, async config => ({
    custom: config.isCustom,
    fallback: config.fallbackModel,
    model: config.model,
  }))).toEqual({ custom: true, fallback: undefined, model: 'gpt-6.1-terra' })
})

it('isolates personal OCR even when a shared result exists', async () => {
  const buffer = await sharp({ create: { width: 100, height: 200, channels: 3, background: 'white' } }).png().toBuffer()
  const access = spyOn(bookRepository, 'getBookForPage').mockResolvedValue({
    userId: 31,
    type: 'manga',
    language: 'en',
    textDirection: 'ltr',
    isPublic: false,
    totalPages: 1,
  })
  const page = spyOn(bookRepository, 'getMangaPage').mockResolvedValue({
    id: 1,
    bookId: 1,
    pageNum: 1,
    imageUrl: '/page.png',
    imageWidth: 100,
    imageHeight: 200,
    ocrData: '[]',
    ocrVersion: 'shared',
    ocrRevision: null,
  })
  const file = spyOn(storageService, 'getFile').mockResolvedValue({ buffer, contentType: 'image/png' })
  const save = spyOn(bookRepository, 'updateMangaPageOcr').mockRejectedValue(new Error('Unexpected shared write'))

  try {
    const first = await post('books/1/page/1/ocr-device', {})
    expect(first.status).toBe(200)
    const { deviceTurn, messages } = await first.json()
    expect(messages[1].jpegImages[0]).toStartWith('/9j/')
    const response = await post('llm/device-result', { ticket: deviceTurn, text: '[{"text":"Hello","box":[0,0,999,999]}]' })
    const data = await response.json()
    expect(data.ocrBlocks[0]).toMatchObject({ text: 'Hello', w: 100, h: 200 })
    expect(data.ocrBlocks[0].html).toContain('sentence')
    expect(save).not.toHaveBeenCalled()
  }
  finally {
    access.mockRestore()
    page.mockRestore()
    file.mockRestore()
    save.mockRestore()
  }
})
