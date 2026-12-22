import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { DefaultAnalysisRepository } from './analysis.repository'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  getAnalysis: vi.fn(),
  saveAnalysis: vi.fn(),
  analyze: vi.fn(),
  getCacheScope: vi.fn(() => 'u1'),
}))
vi.mock('~/01.shared/lib/env', () => ({ isTauri: true }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('~/01.shared/services/api.service', () => ({ api: { books: { analyze: mocks.analyze } } }))
vi.mock('~/01.shared/services/offline.service', () => ({ offlineService: mocks, getAppLanguage: () => 'ru' }))

const repo = new DefaultAnalysisRepository()
function word() {
  return repo.analyze(
    1,
    '书',
    'zh',
    '一本书',
    undefined,
    'word',
  )
}
const result = { translation: 'книга', transcription: '', grammarRules: [], vocabulary: [] }
beforeEach(async () => {
  vi.resetAllMocks()
  mocks.invoke.mockResolvedValueOnce({ session: 's', models: ['model'] })
  await repo.chatgpt.connect()
  repo.chatgpt.selection.model = 'model'
})
afterEach(() => repo.chatgpt.disconnect())

it('isolates personal results and allows switching back to the server', async () => {
  mocks.invoke.mockResolvedValueOnce({ text: JSON.stringify(result), input: 20, output: 5 })
  await expect(word()).resolves.toEqual(result)
  await expect(word()).resolves.toEqual(result)
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
  expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({
    model: 'model',
    input: 'Текст: 书\nКонтекст: 一本书',
  }))
  expect(mocks.saveAnalysis).not.toHaveBeenCalled()
  repo.chatgpt.selection.model = ''
  mocks.analyze.mockResolvedValueOnce(result)
  mocks.saveAnalysis.mockResolvedValueOnce(true)
  await repo.analyze(1, '一本书', 'zh')
  expect(mocks.analyze).toHaveBeenCalledTimes(1)
})
it('uses preloaded analysis before spending plan usage', async () => {
  mocks.getAnalysis.mockResolvedValueOnce(result)
  await expect(word()).resolves.toEqual(result)
  expect(mocks.invoke).toHaveBeenCalledTimes(1)
})
it('rejects stale results and clears the connection on account change', async () => {
  mocks.invoke.mockImplementationOnce(async () => {
    await runSessionCleanup()

    return JSON.stringify(result)
  })
  await expect(word()).rejects.toMatchObject({ name: 'AbortError' })
  expect(repo.chatgpt.status.connected).toBe(false)
  expect(mocks.saveAnalysis).not.toHaveBeenCalled()
})
it('never silently falls back on invalid output or quota exhaustion', async () => {
  mocks.invoke.mockResolvedValueOnce({ text: '{}', input: 20, output: 5 }).mockRejectedValueOnce('limit')
  await expect(word()).rejects.toThrow()
  await expect(word()).rejects.toThrow()
  expect(repo.chatgpt.status.error).toBe('limit')
  expect(mocks.analyze).not.toHaveBeenCalled()
})

it('distinguishes region restrictions from expired credentials and quota errors', async () => {
  mocks.invoke.mockRejectedValueOnce('region')
  await expect(word()).rejects.toThrow()
  expect(repo.chatgpt.status.error).toBe('region')
  expect(mocks.analyze).not.toHaveBeenCalled()

  await repo.chatgpt.disconnect()
  mocks.invoke.mockRejectedValueOnce('region')
  await repo.chatgpt.connect()
  expect(repo.chatgpt.status.connected).toBe(false)
  expect(repo.chatgpt.status.error).toBe('region')
})

it('selects Terra for both tasks only when available and allows overrides', async () => {
  expect(repo.chatgpt.status.models).toEqual(['model'])
  await repo.chatgpt.disconnect()
  const terra = 'gpt-6.1-terra'
  mocks.invoke.mockResolvedValueOnce({ session: 's2', models: ['model', terra] })
  await repo.chatgpt.connect()
  expect(repo.chatgpt.selection).toEqual({ model: terra, ocr: '', enhanced: '' })

  mocks.invoke.mockResolvedValueOnce({ text: JSON.stringify(result), input: 20, output: 5 })
  await word()
  expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({ model: terra }))
  repo.chatgpt.selection.model = 'model'
  mocks.invoke.mockResolvedValueOnce({ text: JSON.stringify(result), input: 20, output: 5 })
  await word()
  expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({ model: 'model' }))
  mocks.invoke.mockResolvedValueOnce({ text: JSON.stringify(result), input: 20, output: 5 })
  await repo.analyze(1, '我在看书。', 'zh')
  expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({ model: 'model' }))
  await repo.chatgpt.disconnect()
  expect(repo.chatgpt.selection).toEqual({ model: '', ocr: '', enhanced: '' })
})

it('preserves review history and rejects the previous model after a switch', async () => {
  const { deviceTextSession } = await import('./chatgpt')
  const session = deviceTextSession()!
  mocks.invoke.mockResolvedValueOnce({ text: 'corrected', input: 20, output: 5 })
  await expect(session.generate([
    { role: 'system', content: 'Translate' },
    { role: 'user', content: '书' },
    { role: 'assistant', content: 'draft' },
    { role: 'user', content: 'Review' },
  ])).resolves.toBe('corrected')
  expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({
    instructions: 'Translate',
    history: [{ role: 'user', content: '书' }, { role: 'assistant', content: 'draft' }],
    input: 'Review',
    model: 'model',
  }))
  repo.chatgpt.selection.model = ''
  await expect(session.generate([{ role: 'user', content: 'retry' }])).rejects.toMatchObject({ name: 'AbortError' })
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
})

it('routes both OCR modes independently and records usage by model and feature', async () => {
  const { deviceTextSession } = await import('./chatgpt')
  const sol = 'gpt-6.2-sol'
  const astra = 'gpt-6.3-astra'
  const client = repo.chatgpt
  await client.disconnect()
  localStorage.clear()
  mocks.invoke.mockResolvedValueOnce({ session: 'ocr', models: [sol, astra] })
  await client.connect()
  expect(client.selection).toEqual({ model: '', ocr: sol, enhanced: astra })
  expect(deviceTextSession()).toBeUndefined()

  for (const [feature, model] of [['ocr', sol], ['enhanced', astra]] as const) {
    mocks.invoke.mockResolvedValueOnce({ text: '[]', input: 100, output: 12 })
    const session = deviceTextSession(feature)!
    await session.generate([{ role: 'user', content: 'read', jpegImages: ['aGVsbG8='] }])
    expect(mocks.invoke).toHaveBeenLastCalledWith('chatgpt_analysis', expect.objectContaining({ model, images: ['data:image/jpeg;base64,aGVsbG8='] }))
  }

  expect(client.usage(1, 'model').rows.map(row => row.name)).toEqual([sol, astra])
  expect(client.usage(1, 'feature').rows.map(row => row.name)).toEqual(['ocr', 'enhanced'])
  expect(client.usage(1, 'model').total).toMatchObject({ calls: 2, input: 200, output: 24 })
  expect(JSON.stringify(localStorage)).not.toContain('aGVsbG8=')
})

it('counts one completed request for two identical cached lookups', async () => {
  localStorage.clear()
  mocks.invoke.mockResolvedValueOnce({ text: JSON.stringify(result), input: 12, output: 4 })
  await word()
  await word()
  expect(repo.chatgpt.usage(1, 'feature').rows).toMatchObject([{ name: 'word', calls: 1 }])
})
