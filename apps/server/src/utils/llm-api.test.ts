import type { Mock } from 'bun:test'
import type { ModelMessage } from '../types'
import { afterEach, beforeEach, expect, it, mock, spyOn } from 'bun:test'
import { callLlmApi, callLlmJsonWithRetry } from './llm-api'

const messages: ModelMessage[] = [
  { role: 'system', content: 'Translate the word.' },
  { role: 'user', content: [{ type: 'text', text: 'Book' }] },
  { role: 'assistant', content: 'Книга' },
]
const openAi = { url: 'https://openai.example/v1', key: 'test-key' }
const usage = { promptTokens: 7, completionTokens: 3 }

function openAiResponse(content: unknown) {
  return Response.json({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens },
  })
}

let transport: Mock<typeof fetch>

beforeEach(() => {
  transport = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider request'))
})

afterEach(() => transport.mockRestore())

it('serializes an OpenAI-compatible JSON request and reads text parts and usage', async () => {
  transport.mockResolvedValueOnce(openAiResponse([{ type: 'text', text: 'Кни' }, { text: 'га' }]))
  const signal = new AbortController().signal

  const result = await callLlmApi(
    'test-model',
    messages,
    0.2,
    signal,
    openAi,
    true,
  )

  expect(result).toEqual({ text: 'Книга', usage })
  expect(transport).toHaveBeenCalledTimes(1)
  const [url, init] = transport.mock.calls[0]!
  expect(url).toBe('https://openai.example/v1/chat/completions')
  expect(init).toMatchObject({
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer test-key' },
  })
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'test-model',
    messages: [
      { role: 'system', content: 'Translate the word.' },
      { role: 'user', content: 'Book' },
      { role: 'assistant', content: 'Книга' },
    ],
    temperature: 0.2,
    stream: false,
    response_format: { type: 'json_object' },
  })
})

it('serializes Gemini system instructions, message roles and JSON options', async () => {
  transport.mockResolvedValueOnce(Response.json({
    candidates: [{ content: { parts: [{ text: 'Кни' }, { text: 'га' }] } }],
    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
  }))

  const result = await callLlmApi(
    'gemini-test',
    messages,
    0.2,
    new AbortController().signal,
    {
      url: 'https://generativelanguage.googleapis.com',
      key: 'test-key',
    },
    true,
  )

  expect(result).toEqual({ text: 'Книга', usage })
  expect(transport).toHaveBeenCalledTimes(1)
  const [url, init] = transport.mock.calls[0]!
  expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent')
  expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-key')
  expect(JSON.parse(String(init?.body))).toMatchObject({
    systemInstruction: { parts: [{ text: 'Translate the word.' }] },
    contents: [
      { role: 'user', parts: [{ text: 'Book' }] },
      { role: 'model', parts: [{ text: 'Книга' }] },
    ],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  })
})

it('requests Ollama JSON mode and reads native usage counters', async () => {
  transport.mockResolvedValueOnce(Response.json({
    message: { content: 'Книга' },
    prompt_eval_count: 7,
    eval_count: 3,
  }))

  const result = await callLlmApi(
    'ollama-test',
    messages,
    0.2,
    new AbortController().signal,
    {
      url: 'http://ollama.example:11434',
    },
    true,
  )

  expect(result).toEqual({ text: 'Книга', usage })
  expect(transport).toHaveBeenCalledTimes(1)
  const [url, init] = transport.mock.calls[0]!
  expect(url).toBe('http://ollama.example:11434/api/chat')
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'ollama-test',
    format: 'json',
    stream: false,
    messages: [
      { role: 'system', content: 'Translate the word.' },
      { role: 'user', content: 'Book' },
      { role: 'assistant', content: 'Книга' },
    ],
  })
})

it('retries an unsupported OpenAI JSON parameter with a compatible request', async () => {
  transport
    .mockResolvedValueOnce(new Response('unsupported parameter: response_format', { status: 400 }))
    .mockResolvedValueOnce(openAiResponse('{"translation":"книга"}'))

  await expect(callLlmApi(
    'test-model',
    messages,
    0.2,
    new AbortController().signal,
    openAi,
    true,
  ))
    .resolves
    .toEqual({ text: '{"translation":"книга"}', usage })

  expect(transport).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toHaveProperty('response_format')
  expect(JSON.parse(String(transport.mock.calls[1]?.[1]?.body))).not.toHaveProperty('response_format')
})

it('retries invalid model JSON with context and reports usage from both attempts', async () => {
  const valid = '{"translation":"книга"}'
  transport.mockResolvedValueOnce(openAiResponse('not JSON')).mockResolvedValueOnce(openAiResponse(valid))
  const onUsage = mock()

  const result = await callLlmJsonWithRetry(
    'test-model',
    messages,
    0,
    new AbortController().signal,
    openAi,
    undefined,
    onUsage,
  )

  expect(result).toEqual({
    parsed: { translation: 'книга' },
    text: valid,
    usage: { promptTokens: 14, completionTokens: 6 },
  })
  expect(transport).toHaveBeenCalledTimes(2)
  const retryBody = JSON.parse(String(transport.mock.calls[1]?.[1]?.body))
  expect(retryBody.messages.slice(-2)).toEqual([
    { role: 'assistant', content: 'not JSON' },
    { role: 'user', content: expect.stringContaining('previous response was not valid JSON') },
  ])
  expect(onUsage).toHaveBeenCalledTimes(2)
  expect(onUsage.mock.calls[0]).toEqual([usage, 'not JSON', messages])
  expect(onUsage.mock.calls[1]?.slice(0, 2)).toEqual([usage, valid])
})

it('stops after the second invalid model response', async () => {
  transport.mockResolvedValueOnce(openAiResponse('first invalid')).mockResolvedValueOnce(openAiResponse('second invalid'))

  await expect(callLlmJsonWithRetry(
    'test-model',
    messages,
    0,
    new AbortController().signal,
    openAi,
  ))
    .rejects
    .toThrow('second invalid')
  expect(transport).toHaveBeenCalledTimes(2)
})

it('passes cancellation to the provider transport without retrying', async () => {
  const controller = new AbortController()
  controller.abort(new Error('request cancelled'))
  transport.mockRejectedValueOnce(controller.signal.reason)

  await expect(callLlmApi(
    'test-model',
    messages,
    0,
    controller.signal,
    openAi,
  ))
    .rejects
    .toThrow('request cancelled')
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
})

it('sends bounded JPEG samples as images alongside the metadata request', async () => {
  transport.mockResolvedValueOnce(openAiResponse('{}'))
  await callLlmApi(
    'vision',
    [{ role: 'user', content: 'Book', jpegImages: ['YWJj'] }],
    0,
    AbortSignal.timeout(1000),
    openAi,
  )
  const body = JSON.parse(String(transport.mock.calls[0]?.[1]?.body))
  expect(body.messages[0].content).toEqual([
    { type: 'text', text: 'Book' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YWJj' } },
  ])
})
