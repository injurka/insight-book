import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { isMainThread } from 'node:worker_threads'
import { logger } from '../utils/logger'

// Ищем конфиг в примонтированной папке Docker (если это деплой)
let defaultPath = path.resolve(process.cwd(), 'configs/ai-config.json')

// Если локальная разработка в монорепе (apps/server -> ../../configs)
if (!existsSync(defaultPath)) {
  defaultPath = path.resolve(process.cwd(), '../../configs/ai-config.json')
}

export const CONFIG_PATH = process.env.AI_CONFIG_PATH || defaultPath

export interface ModelPrice {
  input: number
  output: number
}

interface AiConfigFile {
  llm?: { url?: string, key?: string, model?: string, fallbackModel?: string }
  tts?: { url?: string, model?: string, fallbackModel?: string, key?: string }
  stt?: { url?: string, model?: string, fallbackModel?: string, key?: string }
  ocr?: { url?: string, key?: string, model?: string, refinementModel?: string }
  pricing?: Record<string, ModelPrice>
}

const STAT_CHECK_INTERVAL_MS = 5_000

let cachedFileConfig: AiConfigFile = {}
let cachedConfigPath = ''
let cachedMtimeMs = -1
let lastStatCheckedAt = 0

export function invalidateAiConfigCache() {
  cachedFileConfig = {}
  cachedConfigPath = ''
  cachedMtimeMs = -1
  lastStatCheckedAt = 0
}

function loadAiConfigFile(configPath = CONFIG_PATH): AiConfigFile {
  const now = Date.now()

  if (cachedConfigPath === configPath && (now - lastStatCheckedAt) < STAT_CHECK_INTERVAL_MS) {
    return cachedFileConfig
  }

  lastStatCheckedAt = now

  try {
    const stat = statSync(configPath)

    if (cachedConfigPath === configPath && cachedMtimeMs === stat.mtimeMs) {
      return cachedFileConfig
    }

    cachedFileConfig = JSON.parse(readFileSync(configPath, 'utf-8')) as AiConfigFile
    cachedConfigPath = configPath
    cachedMtimeMs = stat.mtimeMs

    return cachedFileConfig
  }
  catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code

    if (code === 'ENOENT') {
      cachedFileConfig = {}
      cachedConfigPath = configPath
      cachedMtimeMs = -1

      return cachedFileConfig
    }

    logger.error(e, '[AI Config] Failed to read config file:')

    return cachedFileConfig
  }
}

export function getAiConfig(configPath = CONFIG_PATH) {
  const fileConfig = loadAiConfigFile(configPath)

  const llmUrl = fileConfig.llm?.url || process.env.LLM_API_URL || 'https://aihubmix.com/v1'
  const llmKey = fileConfig.llm?.key || process.env.LLM_API_KEY || ''

  return {
    llm: {
      url: llmUrl,
      key: llmKey,
      model: fileConfig.llm?.model || process.env.LLM_MODEL || 'gemini-3.1-flash-lite',
      fallbackModel: fileConfig.llm?.fallbackModel || process.env.LLM_FALLBACK_MODEL || 'gpt-4o-mini',
    },
    tts: {
      url: fileConfig.tts?.url || process.env.TTS_API_URL || llmUrl,
      model: fileConfig.tts?.model || process.env.TTS_MODEL || 'gemini-3.8-flash-tts',
      fallbackModel: fileConfig.tts?.fallbackModel || process.env.TTS_FALLBACK_MODEL || 'gpt-4o-mini-tts',
      key: fileConfig.tts?.key || process.env.TTS_API_KEY || llmKey,
    },
    stt: {
      url: fileConfig.stt?.url || process.env.STT_API_URL || llmUrl,
      model: fileConfig.stt?.model || process.env.STT_MODEL || 'whisper-large-v3',
      fallbackModel: fileConfig.stt?.fallbackModel || process.env.STT_FALLBACK_MODEL || 'whisper-large-v3-turbo',
      key: fileConfig.stt?.key || process.env.STT_API_KEY || llmKey,
    },
    ocr: {
      url: fileConfig.ocr?.url || process.env.OCR_API_URL || llmUrl,
      key: fileConfig.ocr?.key || process.env.OCR_API_KEY || llmKey,
      model: fileConfig.ocr?.model || process.env.OCR_MODEL || 'glm-ocr',
      refinementModel: fileConfig.ocr?.refinementModel || process.env.OCR_REFINEMENT_MODEL || 'gemini-3.1-flash-lite',
    },
    pricing: (fileConfig.pricing || {}) as Record<string, ModelPrice>,
  }
}

function redactSecret(value: string): string {
  return value ? '[REDACTED]' : '[EMPTY]'
}

function sanitizeAiConfig(config: ReturnType<typeof getAiConfig>) {
  return {
    ...config,
    llm: { ...config.llm, key: redactSecret(config.llm.key) },
    tts: { ...config.tts, key: redactSecret(config.tts.key) },
    stt: { ...config.stt, key: redactSecret(config.stt.key) },
    ocr: { ...config.ocr, key: redactSecret(config.ocr.key) },
  }
}

// Логируем эффективную конфигурацию один раз при старте сервера.
// API-ключи выводятся только в редактированном виде.
if (isMainThread) {
  const message = existsSync(CONFIG_PATH)
    ? `🤖 AI Config loaded from: ${CONFIG_PATH}`
    : `⚠️ AI Config file not found at ${CONFIG_PATH}, using defaults/env.`

  logger.info({ aiConfig: sanitizeAiConfig(getAiConfig()) }, message)
}
