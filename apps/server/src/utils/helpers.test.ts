import { expect, it } from 'bun:test'
import { getAiConfig } from './ai-config'
import { extractLlmConfig, extractUniqueWordsFromHtml, hashSentence, hashTtsText, mapVoiceToOpenAi, parseLlmJson, safeDecodeUriComponent } from './helpers'

it('decodes Unicode URL parameters and reports invalid encoding as a client error', () => {
  expect(safeDecodeUriComponent('%E6%9B%B8')).toBe('書')
  expect(() => safeDecodeUriComponent('%ZZ')).toThrow('Malformed URL-encoded parameter')
})

it('normalizes cache keys and separates requests with different languages, voices or models', () => {
  expect(hashSentence(' Hello ', 'EN', 'RU')).toBe(hashSentence('hello', 'en', 'ru'))
  expect(hashSentence('hello', 'en', 'ru')).not.toBe(hashSentence('hello', 'en', 'zh'))
  expect(hashTtsText(' Hello ', 'ALLOY', 'TTS-1')).toBe(hashTtsText('hello', 'alloy', 'tts-1'))
  expect(hashTtsText('hello', 'alloy', 'tts-1')).not.toBe(hashTtsText('hello', 'nova', 'tts-1'))
  expect(hashTtsText('hello', 'alloy', 'tts-1')).not.toBe(hashTtsText('hello', 'alloy', 'tts-2'))
  expect(mapVoiceToOpenAi('Zephyr')).toBe('fable')
  expect(mapVoiceToOpenAi('unknown')).toBe('alloy')
})

it('keeps server media providers when the caller overrides the LLM', () => {
  const base = getAiConfig()
  const partial = extractLlmConfig(new Request('http://localhost', {
    headers: { 'X-Custom-Llm-Url': 'https://llm.example' },
  }))
  const custom = extractLlmConfig(new Request('http://localhost', {
    headers: { 'X-Custom-Llm-Url': 'https://llm.example', 'X-Custom-Llm-Model': 'test-model' },
  }))

  expect(partial).toMatchObject({ url: base.llm.url, model: base.llm.model })
  expect(custom).toMatchObject({
    url: 'https://llm.example',
    model: 'test-model',
    fallbackModel: 'test-model',
    key: '',
    isCustom: true,
    ttsUrl: base.tts.url,
    sttUrl: base.stt.url,
    ocrUrl: base.ocr.url,
  })
})

it('deduplicates encoded HTML words and skips malformed or punctuation-only entries', () => {
  const html = '<span data-word="Word"></span><span data-word="Word"></span><span data-word="%E6%9B%B8"></span><span data-word="%ZZ"></span><span data-word="!"></span>'
  expect(extractUniqueWordsFromHtml(html)).toEqual(['Word', 'word', '書'])
})

it('parses JSON embedded in LLM prose and reports malformed JSON', () => {
  expect(parseLlmJson('Result:\n```json\n{"translation":"книга"}\n```')).toEqual({ translation: 'книга' })
  expect(parseLlmJson('Result: [1, 2]')).toEqual([1, 2])
  expect(() => parseLlmJson('Result: {"translation":')).toThrow('JSON Parse Error')
})
