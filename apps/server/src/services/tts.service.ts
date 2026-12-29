import type { LlmConfig, ModelMessage } from '../types'
import type { TtsResult } from '../types/tts'
import { getTtsTextMaxLength } from '@injurka/insight-book-language-utils'
import { asc, eq } from 'drizzle-orm'
import { pinyin } from 'pinyin-pro'
import { convertToMp3, getAudioDurationSeconds } from '~/utils/audio'
import { hashTtsText, mapVoiceToOpenAi, parseLlmJson } from '~/utils/helpers'
import { callLlmJsonWithRetry } from '~/utils/llm-api'
import { singleflight } from '~/utils/singleflight'
import { selectReusableTts, toTtsResult } from '~/utils/tts-cache'
import { ERROR_CODES } from '../constants/error-codes'
import { TOKEN_WEIGHTS } from '../constants/token-weights'
import { db } from '../db'
import * as schema from '../db/schema'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'
import { measureProvider, recordCache } from './ai-metrics'
import { reserveTokens } from './token-reservation'
import { trackConfiguredUsage } from './token.service'

const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-tts'
const DEFAULT_TTS_VOICE = 'default'
const FIRST_PRESET_TTS_VOICE = 'Kore'

async function findReusableTts(text: string, requestedVoice: string) {
  const rows = await db.query.ttsCache.findMany({
    where: eq(schema.ttsCache.text, text),
    orderBy: [asc(schema.ttsCache.createdAt), asc(schema.ttsCache.textHash)],
  })

  return selectReusableTts(rows, requestedVoice)
}

async function generateAndCacheTts(
  userId: number,
  normalizedText: string,
  requestedVoice: string,
  config: LlmConfig,
  forceCacheBypass?: boolean,
): Promise<TtsResult> {
  const previous = await findReusableTts(normalizedText, requestedVoice)

  if (previous && !forceCacheBypass)
    return toTtsResult(previous)

  const voice = requestedVoice === DEFAULT_TTS_VOICE ? FIRST_PRESET_TTS_VOICE : requestedVoice
  const ttsUrl = config.ttsUrl || config.url
  const ttsKey = config.ttsKey || config.key
  const primaryModel = config.ttsModel || DEFAULT_TTS_MODEL
  const fallbackModel = config.fallbackTtsModel!

  const estimatedTokens = Math.max(TOKEN_WEIGHTS.MIN_TTS_TOKENS, normalizedText.length * TOKEN_WEIGHTS.TTS_CHAR_MULTIPLIER)
  await using reservation = await reserveTokens(userId, estimatedTokens)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  if (ttsKey)
    headers.Authorization = `Bearer ${ttsKey}`

  let textToRead = normalizedText

  if (!/[.!?。！？]$/.test(textToRead)) {
    textToRead += '.'
  }

  async function tryGenerate(model: string, voiceName: string, isGemini: boolean) {
    return measureProvider(
      config,
      'tts',
      model,
      async () => {
        const formatToTry = isGemini ? 'wav' : 'mp3'
        const requestBody = {
          model,
          input: textToRead,
          voice: voiceName,
          response_format: formatToTry,
        }

        const response = await fetch(`${ttsUrl}/audio/speech`, {
          method: 'POST',
          headers,
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(60000),
        })

        if (!response.ok) {
          const errorText = await response.text()
          throw new AppError(500, ERROR_CODES.TTS.GENERATION_FAILED, `TTS API error ${response.status}: ${errorText}`)
        }

        const arrayBuffer = await response.arrayBuffer()

        if (arrayBuffer.byteLength === 0) {
          throw new AppError(500, ERROR_CODES.TTS.GENERATION_FAILED, 'TTS API returned empty audio data')
        }

        const rawBuffer = Buffer.from(new Uint8Array(arrayBuffer))

        return await convertToMp3(rawBuffer)
      },
    )
  }

  let audioBuffer: Buffer = Buffer.from(new Uint8Array(0))
  const isPrimaryGemini = primaryModel.toLowerCase().includes('gemini')
  let usedModel = primaryModel
  let usedVoice = voice

  async function generateFallback(fallbackModel: string) {
    logger.info(`[TTS] Trying fallback model (${fallbackModel})...`)
    const isFallbackGemini = fallbackModel.toLowerCase().includes('gemini')
    const fallbackVoice = isFallbackGemini ? voice : mapVoiceToOpenAi(voice)

    try {
      audioBuffer = await tryGenerate(fallbackModel, fallbackVoice, isFallbackGemini)
      usedModel = fallbackModel
      usedVoice = fallbackVoice
    }
    catch (fallbackError: unknown) {
      if ((fallbackError as Error).name === 'AbortError' || (fallbackError as Error).name === 'TimeoutError')
        throw fallbackError

      logger.error(`[TTS] Fallback model (${fallbackModel}) also failed.`)
      throw fallbackError
    }
  }

  try {
    audioBuffer = await tryGenerate(primaryModel, voice, isPrimaryGemini)
  }
  catch (error: unknown) {
    if ((error as Error).name === 'AbortError' || (error as Error).name === 'TimeoutError')
      throw error

    logger.warn(`[TTS] Primary model (${primaryModel}) failed for text: "${normalizedText.substring(0, 20)}". Error: ${(error as Error).message}`)

    if (fallbackModel && fallbackModel !== primaryModel) {
      await generateFallback(fallbackModel)
    }
    else {
      throw error
    }
  }

  // Preserve the cache id on forced replacement so existing book links remain valid.
  const hash = forceCacheBypass && previous
    ? previous.textHash
    : hashTtsText(normalizedText, usedVoice, usedModel)
  const cacheEntry = {
    textHash: hash,
    text: normalizedText,
    audioBlob: audioBuffer,
    model: usedModel,
    provider: new URL(ttsUrl!).hostname,
    requestedVoice: voice,
    voice: usedVoice,
    createdAt: new Date().toISOString(),
  }
  await db.insert(schema.ttsCache).values(cacheEntry).onConflictDoUpdate({
    target: schema.ttsCache.textHash,
    set: cacheEntry,
  })

  const durationSeconds = await getAudioDurationSeconds(audioBuffer)
  const billableTokens = Math.max(TOKEN_WEIGHTS.MIN_TTS_TOKENS, normalizedText.length * TOKEN_WEIGHTS.TTS_CHAR_MULTIPLIER)

  await trackConfiguredUsage(
    config,
    userId,
    'tts_generation',
    usedModel,
    billableTokens,
    0,
    normalizedText,
    `[AUDIO BASE64, duration: ${durationSeconds}s]`,
    { outputAudioSeconds: durationSeconds },
    reservation,
  )

  return toTtsResult(cacheEntry)
}

function normalizeTtsText(text: string): string {
  const normalizedText = text.trim()

  if (!normalizedText)
    throw new AppError(400, ERROR_CODES.TTS.TEXT_REQUIRED, 'Text is required')

  const maxLength = getTtsTextMaxLength(normalizedText)

  if (normalizedText.length > maxLength) {
    throw new AppError(
      400,
      ERROR_CODES.TTS.TEXT_TOO_LONG,
      'Text is too long for TTS',
      { maxLength },
    )
  }

  return normalizedText
}

export async function getCachedTts(text: string, voice = DEFAULT_TTS_VOICE): Promise<TtsResult | null> {
  const cached = await findReusableTts(normalizeTtsText(text), voice)

  return cached ? toTtsResult(cached) : null
}

export async function generateTts(
  userId: number,
  bookId: number | null,
  text: string,
  config: LlmConfig,
  selectedVoice?: string,
  forceCacheBypass?: boolean,
): Promise<TtsResult> {
  const normalizedText = normalizeTtsText(text)
  const ttsUrl = config.ttsUrl || config.url

  if (!ttsUrl)
    throw new AppError(500, ERROR_CODES.TTS.NOT_CONFIGURED, 'TTS API not configured')

  const requestedVoice = selectedVoice || DEFAULT_TTS_VOICE

  const cached = await findReusableTts(normalizedText, requestedVoice)

  if (!forceCacheBypass)
    void recordCache('tts_generation', Number(!!cached), Number(!cached))

  const result = cached && !forceCacheBypass
    ? toTtsResult(cached)
    : await singleflight.do(`tts:${forceCacheBypass ? 'replace' : 'reuse'}:${normalizedText}:${requestedVoice}`, () =>
        generateAndCacheTts(
          userId,
          normalizedText,
          requestedVoice,
          config,
          forceCacheBypass,
        ))

  if (bookId) {
    await db.insert(schema.bookTtsCache).values({ bookId, textHash: result.cache.id }).onConflictDoNothing()
  }

  return result
}

function calculatePhoneticSimilarity(expected: string, heard: string, language: string): number {
  let s1 = expected.toLowerCase().replace(/[.,!?;:()\s]/g, '')
  let s2 = heard.toLowerCase().replace(/[.,!?;:()\s]/g, '')

  if (language.startsWith('zh')) {
    s1 = pinyin(expected, { toneType: 'num', type: 'array' }).join('')
    s2 = pinyin(heard, { toneType: 'num', type: 'array' }).join('')
  }

  if (s1.length === 0 && s2.length === 0)
    return 100

  if (s1.length === 0 || s2.length === 0)
    return 0

  const matrix = Array.from({ length: s1.length + 1 }, () => Array.from({ length: s2.length + 1 }).fill(0)) as number[][]

  for (let i = 0; i <= s1.length; i++) matrix[i][0] = i

  for (let j = 0; j <= s2.length; j++) matrix[0][j] = j

  for (let i = 1; i <= s1.length; i++) {
    for (let j = 1; j <= s2.length; j++) {
      if (s1[i - 1] === s2[j - 1]) {
        matrix[i][j] = matrix[i - 1][j - 1]
      }
      else {
        matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1)
      }
    }
  }

  const distance = matrix[s1.length][s2.length]
  const maxLength = Math.max(s1.length, s2.length)

  return Math.max(0, Math.round(((maxLength - distance) / maxLength) * 100))
}

export async function checkPronunciationAudio(
  userId: number,
  word: string,
  language: string,
  targetLang: string,
  audioFile: File,
  config: LlmConfig,
) {
  const getErrorMsg = (type: 'not_configured' | 'recognition_failed', detail?: string) => {
    if (type === 'not_configured') {
      if (targetLang === 'ru')
        return 'LLM API не настроен'

      if (targetLang === 'zh')
        return 'LLM API 未配置'

      return 'LLM API is not configured'
    }

    const suffix = detail ? `: ${detail}` : ''

    if (targetLang === 'ru')
      return `Ошибка распознавания речи${suffix}`

    if (targetLang === 'zh')
      return `语音识别错误${suffix}`

    return `Speech recognition error${suffix}`
  }

  if (!config.url)
    throw new AppError(500, ERROR_CODES.TTS.NOT_CONFIGURED, getErrorMsg('not_configured'))

  const arrayBuffer = await audioFile.arrayBuffer()
  const audioBuffer = Buffer.from(arrayBuffer)
  const inputDurationSeconds = await getAudioDurationSeconds(audioBuffer)
  const billableSttTokens = Math.max(TOKEN_WEIGHTS.MIN_STT_TOKENS, Math.round(inputDurationSeconds * TOKEN_WEIGHTS.STT_SECOND_MULTIPLIER))

  await using reservation = await reserveTokens(userId, billableSttTokens, Math.ceil(inputDurationSeconds * 32) + 32)

  let apiUrl = config.sttUrl || config.url

  if (apiUrl.endsWith('/chat/completions')) {
    apiUrl = apiUrl.replace(/\/chat\/completions$/, '/audio/transcriptions')
  }
  else if (apiUrl.endsWith('/v1')) {
    apiUrl = `${apiUrl}/audio/transcriptions`
  }
  else {
    apiUrl = `${apiUrl}/v1/audio/transcriptions`
  }

  const sttModel = config.sttModel!
  const fallbackSttModel = config.fallbackSttModel
  const sttKey = config.sttKey || config.key

  const doSttRequest = (model: string) => measureProvider(
    config,
    'stt',
    model,
    async () => {
      const fd = new FormData()
      fd.append('file', audioFile)
      fd.append('model', model)
      fd.append('prompt', 'Transcribe exactly what is spoken phonetically, even if it contains tonal or pronunciation errors. Do not auto-correct.')

      if (language) {
        fd.append('language', language.substring(0, 2))
      }

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: sttKey ? { Authorization: `Bearer ${sttKey}` } : {},
        body: fd,
        signal: AbortSignal.timeout(30000),
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`STT API Error: ${response.status} ${errorText}`)
      }

      return response.json() as Promise<{ text?: string, usage?: { prompt_tokens?: number, completion_tokens?: number } }>
    },
  )

  try {
    async function transcribe() {
      let data: { text?: string, usage?: { prompt_tokens?: number, completion_tokens?: number } }
      let usedSttModel = sttModel

      try {
        data = await doSttRequest(sttModel)
      }
      catch (primaryErr: unknown) {
        if (fallbackSttModel && fallbackSttModel !== sttModel) {
          logger.warn(`[STT] Primary model (${sttModel}) failed, trying fallback (${fallbackSttModel})...`)
          data = await doSttRequest(fallbackSttModel)
          usedSttModel = fallbackSttModel
        }
        else {
          throw primaryErr
        }
      }

      return { data, usedSttModel }
    }

    const { data, usedSttModel } = await transcribe()

    const heardText = data.text?.trim() || ''

    const textSimilarity = calculatePhoneticSimilarity(word, heardText, language)

    let finalScore = textSimilarity
    let heardPhonetic = ''
    let mistakeAnalysis = ''

    const sttCompletionTokens = data.usage?.completion_tokens || heardText.length
    await trackConfiguredUsage(
      config,
      userId,
      'check_pronunciation_stt',
      usedSttModel,
      billableSttTokens,
      sttCompletionTokens,
      `[AUDIO ${Math.round(audioFile.size / 1024)}KB, duration: ${inputDurationSeconds}s]`,
      heardText,
      { inputAudioSeconds: inputDurationSeconds },
      reservation,
    )

    async function evaluatePronunciation() {
      if (heardText && textSimilarity < 100) {
        try {
          const messages: ModelMessage[] = [
            {
              role: 'system',
              content: `You are a strict phonetic and linguistic analyzer. The user was supposed to pronounce a word in ${language}.
Analyze the pronunciation mistake phonetically (e.g., Pinyin tones, Romaji, consonants/vowels).
Return ONLY valid JSON.
Output STRICT JSON ONLY. Never use backticks for strings.
{
  "score": <number 0-100, based on phonetic similarity, not just text similarity>,
  "heard_phonetic": "<phonetic transcription (pinyin/romaji/etc) of what they actually said>",
  "mistake_analysis": "<Brief explanation of the mistake in ${targetLang}. e.g., 'You said J instead of ZH', 'Wrong tone'>."
}`,
            },
            { role: 'user', content: `Expected word: ${word}\nHeard by STT: ${heardText}` },
          ]
          const llmModel = config.model!

          const { parsed } = await callLlmJsonWithRetry<{ score?: number, heard_phonetic?: string, mistake_analysis?: string }>(
            llmModel,
            messages,
            0.2,
            AbortSignal.timeout(15000),
            config,
            raw => parseLlmJson<{ score?: number, heard_phonetic?: string, mistake_analysis?: string }>(raw),
            { userId, action: 'check_pronunciation_llm' },
          )

          if (parsed.score !== undefined)
            finalScore = parsed.score

          heardPhonetic = parsed.heard_phonetic || ''
          mistakeAnalysis = parsed.mistake_analysis || ''
        }
        catch (e) {
          logger.warn(e, '[Audio Service] Failed to analyze heard text via LLM:')
        }
      }
      else if (textSimilarity === 100) {
        mistakeAnalysis = targetLang === 'ru' ? 'Идеальное произношение!' : (targetLang === 'zh' ? '发音完美！' : 'Perfect pronunciation!')
      }
    }

    await evaluatePronunciation()

    return {
      heardText,
      score: finalScore,
      heardPhonetic,
      mistakeAnalysis,
    }
  }
  catch (err: unknown) {
    if (!(err instanceof Error))
      return

    if (err.name === 'AbortError' || err.name === 'TimeoutError')
      return

    logger.error(err, '[Audio Service] Pronunciation Check Failed:')
    throw new AppError(500, ERROR_CODES.TTS.GENERATION_FAILED, getErrorMsg('recognition_failed', err.message))
  }
}

export async function transcribeAudio(
  userId: number,
  audioFile: File,
  language: string | undefined,
  config: LlmConfig,
): Promise<{ text: string }> {
  if (!config.url)
    throw new AppError(500, ERROR_CODES.TTS.NOT_CONFIGURED, 'LLM/STT API not configured')

  if (audioFile.size > 20 * 1024 * 1024)
    throw new AppError(413, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Audio file exceeds maximum size of 20 MB')

  const arrayBuffer = await audioFile.arrayBuffer()
  const audioBuffer = Buffer.from(arrayBuffer)
  const inputDurationSeconds = await getAudioDurationSeconds(audioBuffer)
  const billableSttTokens = Math.max(TOKEN_WEIGHTS.MIN_STT_TOKENS, Math.round(inputDurationSeconds * TOKEN_WEIGHTS.STT_SECOND_MULTIPLIER))

  await using reservation = await reserveTokens(userId, billableSttTokens, Math.ceil(inputDurationSeconds * 32) + 32)

  let apiUrl = config.sttUrl || config.url

  if (apiUrl.endsWith('/chat/completions')) {
    apiUrl = apiUrl.replace(/\/chat\/completions$/, '/audio/transcriptions')
  }
  else if (apiUrl.endsWith('/v1')) {
    apiUrl = `${apiUrl}/audio/transcriptions`
  }
  else {
    apiUrl = `${apiUrl}/v1/audio/transcriptions`
  }

  const sttModel = config.sttModel || 'whisper-large-v3'
  const fallbackSttModel = config.fallbackSttModel
  const sttKey = config.sttKey || config.key

  const doSttRequest = (model: string) => measureProvider(
    config,
    'stt',
    model,
    async () => {
      const fd = new FormData()
      fd.append('file', audioFile)
      fd.append('model', model)
      fd.append('prompt', 'Transcribe verbatim exactly what is spoken word-for-word, phonetically and grammatically as uttered, even if it contains mistakes, ungrammatical constructions, or hesitation. Do not auto-correct or fix any mistakes.')

      if (language) {
        fd.append('language', language.substring(0, 2))
      }

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: sttKey ? { Authorization: `Bearer ${sttKey}` } : {},
        body: fd,
        signal: AbortSignal.timeout(30000),
      })

      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`STT API Error: ${response.status} ${errorText}`)
      }

      return response.json() as Promise<{ text?: string, usage?: { prompt_tokens?: number, completion_tokens?: number } }>
    },
  )

  try {
    let data: { text?: string, usage?: { prompt_tokens?: number, completion_tokens?: number } }
    let usedSttModel = sttModel

    try {
      data = await doSttRequest(sttModel)
    }
    catch (primaryErr: unknown) {
      if (fallbackSttModel && fallbackSttModel !== sttModel) {
        logger.warn(`[STT] Primary model (${sttModel}) failed, trying fallback (${fallbackSttModel})...`)
        data = await doSttRequest(fallbackSttModel)
        usedSttModel = fallbackSttModel
      }
      else {
        throw primaryErr
      }
    }

    const heardText = data.text?.trim() || ''
    const sttCompletionTokens = data.usage?.completion_tokens || heardText.length

    await trackConfiguredUsage(
      config,
      userId,
      'dialogue_stt_transcribe',
      usedSttModel,
      billableSttTokens,
      sttCompletionTokens,
      `[AUDIO ${Math.round(audioFile.size / 1024)}KB, duration: ${inputDurationSeconds}s]`,
      heardText,
      { inputAudioSeconds: inputDurationSeconds },
      reservation,
    )

    return { text: heardText }
  }
  catch (err: unknown) {
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
      return { text: '' }

    logger.error(err, '[Audio Service] STT Transcription Failed:')
    throw new AppError(500, ERROR_CODES.TTS.GENERATION_FAILED, 'Transcription failed')
  }
}
