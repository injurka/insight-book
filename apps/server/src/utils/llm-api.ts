import type { LlmConfig, ModelMessage } from '~/types'
import { measureProvider } from '../services/ai-metrics'
import { reserveTokens } from '../services/token-reservation'
import { trackConfiguredUsage } from '../services/token.service'
import { logger } from '../utils/logger'
import { AppError } from './errors'
import { parseLlmJson } from './helpers'
import { recordAiMetric } from './metrics'
import { assertSafeOutboundUrl, pinnedFetch } from './outbound-url'

const MAX_OUTPUT_TOKENS = 8192

interface Billing {
  userId: number
  action: string
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: ModelMessage['content']
}

interface GeminiContent {
  role: 'user' | 'model'
  parts: Array<{ text: string } | { inlineData: { mimeType: string, data: string } }>
}

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
}

class LlmHttpError extends Error {
  status?: number
  body?: string

  constructor(message: string, status?: number, body?: string) {
    super(message)
    this.name = 'LlmHttpError'
    this.status = status
    this.body = body
  }
}

async function callLlmApi(
  modelName: string,
  messages: ModelMessage[],
  temperature: number,
  signal: AbortSignal,
  config: LlmConfig,
  forceJson: boolean = false,
  billing?: Billing,
): Promise<{ text: string, usage: TokenUsage }> {
  if (config.isCustom) {
    await assertSafeOutboundUrl(config.url, { label: 'Custom LLM URL' })
  }

  // Never store image bytes in the usage log. Budget each resized image separately.
  const input = JSON.stringify(messages, (key, value) => key === 'jpegImages' ? undefined : value)
  const imageBudget = messages.reduce((sum, message) => sum + (message.jpegImages?.length ?? 0) * 2048, 0)
  // Budget UTF-8 bytes plus message framing, then reconcile provider counts.
  const inputBudget = imageBudget + Buffer.byteLength(input) + messages.length * 12 + 8
  await using reservation = billing ? await reserveTokens(billing.userId, inputBudget, MAX_OUTPUT_TOKENS) : undefined

  try {
    const result = await measureProvider(
      config,
      'llm',
      modelName,
      () => dispatchLlm(
        modelName,
        messages,
        temperature,
        signal,
        config,
        forceJson,
        reservation?.outputLimit,
      ),
    )

    if (billing && reservation) {
      const usage = result.usage

      if (!usage.promptTokens && !usage.completionTokens) {
        usage.promptTokens = inputBudget
        usage.completionTokens = Math.min(reservation.outputLimit, Buffer.byteLength(result.text))
      }

      await trackConfiguredUsage(
        config,
        billing.userId,
        billing.action,
        modelName,
        usage.promptTokens,
        usage.completionTokens,
        input,
        result.text,
        undefined,
        reservation,
      )
    }

    recordAiMetric('llm', modelName, 'ok')

    return result
  }
  catch (error: unknown) {
    recordAiMetric('llm', modelName, 'error')

    if (error instanceof AppError)
      throw error

    const errObj = error as { message?: string }
    throw new Error(`AI SDK Error[${modelName}]: ${errObj?.message || JSON.stringify(error)} `)
  }
}

async function dispatchLlm(
  modelName: string,
  messages: ModelMessage[],
  temperature: number,
  signal: AbortSignal,
  config: LlmConfig,
  forceJson: boolean = false,
  outputLimit?: number,
): Promise<{ text: string, usage: TokenUsage }> {
  if (isOllamaNativeUrl(config.url)) {
    return await callOllamaNative({
      modelName,
      messages,
      temperature,
      signal,
      config,
      forceJson,
      outputLimit,
    })
  }

  if (isGeminiNativeUrl(config.url)) {
    return await callGeminiNative({
      modelName,
      messages,
      temperature,
      signal,
      config,
      forceJson,
      outputLimit,
    })
  }

  return await callOpenAiCompatible({
    modelName,
    messages,
    temperature,
    signal,
    config,
    forceJson,
    outputLimit,
  })
}

/**
 * Универсальная обертка для запросов с автоматическим Retry в случае невалидного JSON
 */
async function callLlmJsonWithRetry<T = unknown>(
  modelName: string,
  messages: ModelMessage[],
  temperature: number,
  signal: AbortSignal,
  config: LlmConfig,
  parseFn: (text: string) => T = parseLlmJson,
  onTokenUsage?: Billing | ((usage: TokenUsage, rawText: string, messagesUsed: ModelMessage[]) => void),
): Promise<{ parsed: T, text: string, usage: TokenUsage }> {
  const billing = typeof onTokenUsage === 'object' ? onTokenUsage : undefined
  // Для JSON структуры принудительно требуем JSON формат
  const res = await callLlmApi(
    modelName,
    messages,
    temperature,
    signal,
    config,
    true,
    billing,
  )
  const rawResponse = res.text
  const usage = res.usage

  if (typeof onTokenUsage === 'function') {
    onTokenUsage(usage, rawResponse, messages)
  }

  try {
    const parsed = parseFn(rawResponse)

    return { parsed, text: rawResponse, usage }
  }
  catch (parseError: unknown) {
    const err = parseError as Error
    logger.warn(`[LLM JSON Parse Retry] First attempt failed to parse JSON. Error: ${err.message || err}. Retrying...`)

    // Отправляем модели её же ответ и текст ошибки парсинга, требуя строгий JSON
    const retryMessages: ModelMessage[] = [
      ...messages,
      { role: 'assistant', content: rawResponse },
      {
        role: 'user',
        content: `Your previous response was not valid JSON. Please fix it. Error details: ${err.message || err}. Make sure to output ONLY valid JSON.`,
      },
    ]

    const retryRes = await callLlmApi(
      modelName,
      retryMessages,
      temperature,
      signal,
      config,
      true,
      billing,
    )
    const retryRawResponse = retryRes.text
    const retryUsage = retryRes.usage

    if (typeof onTokenUsage === 'function') {
      onTokenUsage(retryUsage, retryRawResponse, retryMessages)
    }

    try {
      const parsed = parseFn(retryRawResponse)
      const combinedUsage = {
        promptTokens: usage.promptTokens + retryUsage.promptTokens,
        completionTokens: usage.completionTokens + retryUsage.completionTokens,
      }

      return { parsed, text: retryRawResponse, usage: combinedUsage }
    }
    catch (retryParseError: unknown) {
      const err = retryParseError as { message?: string }
      logger.error(`[LLM JSON Parse Retry] Second attempt also failed to parse JSON. Error: ${err.message || err}`)
      throw retryParseError
    }
  }
}

export { callLlmApi, callLlmJsonWithRetry }

async function callOpenAiCompatible(params: {
  modelName: string
  messages: ModelMessage[]
  temperature: number
  signal: AbortSignal
  config: LlmConfig
  forceJson?: boolean
  outputLimit?: number
}): Promise<{ text: string, usage: TokenUsage }> {
  const {
    modelName,
    messages,
    temperature,
    signal,
    config,
    forceJson,
  } = params

  const url = buildOpenAiChatCompletionsUrl(config.url)

  const baseBody: Record<string, unknown> = {
    model: modelName,
    messages: toOpenAiMessages(messages),
    temperature,
    stream: false,
    max_tokens: params.outputLimit ?? MAX_OUTPUT_TOKENS,
  }

  // Native JSON Mode для OpenAI
  if (forceJson) {
    baseBody.response_format = { type: 'json_object' }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  if (config.key) {
    headers.Authorization = `Bearer ${config.key}`
  }

  function buildRequestVariants() {
    const bodyVariants: Record<string, unknown>[] = [
      baseBody,
    ]

    if (forceJson) {
      const withoutResponseFormat = { ...baseBody }
      delete withoutResponseFormat.response_format
      bodyVariants.push(withoutResponseFormat)
    }

    // Some OpenAI-compatible servers only support max_completion_tokens.
    for (const variant of [...bodyVariants]) {
      const { max_tokens: limit, ...rest } = variant
      bodyVariants.push({ ...rest, max_completion_tokens: limit })
    }

    return bodyVariants
  }

  const bodyVariants = buildRequestVariants()

  let lastError: unknown

  for (const body of bodyVariants) {
    try {
      const data = await postJson<{ choices?: { message?: { content?: string | Array<{ type?: string, text?: string }> } }[], usage?: { prompt_tokens?: number, completion_tokens?: number } }>({
        url,
        body,
        signal,
        headers,
        disallowRedirects: Boolean(config.isCustom),
      })

      const content = data?.choices?.[0]?.message?.content
      const promptTokens = data?.usage?.prompt_tokens || 0
      const completionTokens = data?.usage?.completion_tokens || 0
      const usage = { promptTokens, completionTokens }

      if (typeof content === 'string') {
        return { text: content, usage }
      }

      if (Array.isArray(content)) {
        const text = content
          .map((part: { type?: string, text?: string } | string) => {
            if (typeof part === 'string')
              return part

            if (part?.type === 'text')
              return part.text ?? ''

            if ('text' in part)
              return part.text ?? ''

            return ''
          })
          .join('')

        if (text) {
          return { text, usage }
        }
      }

      throw new Error(`Пустой ответ от OpenAI-compatible API: ${JSON.stringify(data)}`)
    }
    catch (error: unknown) {
      lastError = error

      if (!isProbablyUnsupportedParameterError(error)) {
        throw error
      }
    }
  }

  throw lastError
}

async function callGeminiNative(params: {
  modelName: string
  messages: ModelMessage[]
  temperature: number
  signal: AbortSignal
  config: LlmConfig
  forceJson?: boolean
  outputLimit?: number
}): Promise<{ text: string, usage: TokenUsage }> {
  const {
    modelName,
    messages,
    temperature,
    signal,
    config,
    forceJson,
  } = params

  const url = buildGeminiGenerateContentUrl(config.url, modelName)

  const { systemText, contents } = toGeminiMessages(messages)

  const baseBody: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: params.outputLimit ?? MAX_OUTPUT_TOKENS,
    } as Record<string, unknown>,
  }

  if (systemText) {
    baseBody.systemInstruction = {
      parts: [{ text: systemText }],
    }
  }

  function buildRequestVariants() {
    const bodyVariants: Record<string, unknown>[] = []

    {
      const body = structuredCloneJson(baseBody) as { generationConfig: Record<string, unknown>, systemInstruction?: unknown, contents: GeminiContent[] }

      if (forceJson) {
        body.generationConfig.responseMimeType = 'application/json'
        body.generationConfig.response_mime_type = 'application/json'
      }

      body.generationConfig.thinkingConfig = { thinkingBudget: 0 }
      bodyVariants.push(body)
    }

    {
      const body = structuredCloneJson(baseBody) as { generationConfig: Record<string, unknown>, systemInstruction?: unknown, contents: GeminiContent[] }

      if (forceJson) {
        body.generationConfig.responseMimeType = 'application/json'
        body.generationConfig.response_mime_type = 'application/json'
      }

      bodyVariants.push(body)
    }

    bodyVariants.push(structuredCloneJson(baseBody))

    return bodyVariants
  }

  const bodyVariants = buildRequestVariants()

  let lastError: unknown

  for (const body of bodyVariants) {
    try {
      const data = await postJson<{ candidates?: { content?: { parts?: { text?: string }[] } }[], usageMetadata?: { promptTokenCount?: number, candidatesTokenCount?: number } }>({
        url,
        body,
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...(config.key ? { 'x-goog-api-key': config.key } : {}),
        },
        disallowRedirects: Boolean(config.isCustom),
      })

      const parts = data?.candidates?.[0]?.content?.parts
      const promptTokens = data?.usageMetadata?.promptTokenCount || 0
      const completionTokens = data?.usageMetadata?.candidatesTokenCount || 0
      const usage = { promptTokens, completionTokens }

      if (Array.isArray(parts)) {
        const text = parts
          .map((part: { text?: string }) => part?.text ?? '')
          .join('')

        if (text) {
          return { text, usage }
        }
      }

      throw new Error(`Пустой ответ от Gemini API: ${JSON.stringify(data)}`)
    }
    catch (error: unknown) {
      lastError = error

      if (!isProbablyUnsupportedParameterError(error)) {
        throw error
      }
    }
  }

  throw lastError
}

async function callOllamaNative(params: {
  modelName: string
  messages: ModelMessage[]
  temperature: number
  signal: AbortSignal
  config: LlmConfig
  forceJson?: boolean
  outputLimit?: number
}): Promise<{ text: string, usage: TokenUsage }> {
  const {
    modelName,
    messages,
    temperature,
    signal,
    config,
    forceJson,
  } = params

  const url = buildOllamaChatUrl(config.url)

  const body: Record<string, unknown> = {
    model: modelName,
    messages: toOllamaMessages(messages),
    stream: false,
    keep_alive: '-1',
    options: {
      temperature,
      num_ctx: 8192,
      num_predict: params.outputLimit ?? MAX_OUTPUT_TOKENS,
    },
  }

  // Native JSON Mode для Ollama
  if (forceJson) {
    body.format = 'json'
  }

  const data = await postJson<{ message?: { content?: string }, prompt_eval_count?: number, eval_count?: number }>({
    url,
    body,
    signal,
    headers: {
      'Content-Type': 'application/json',
    },
    disallowRedirects: Boolean(config.isCustom),
  })

  const content = data?.message?.content
  const promptTokens = data?.prompt_eval_count || 0
  const completionTokens = data?.eval_count || 0
  const usage = { promptTokens, completionTokens }

  if (typeof content === 'string') {
    return { text: content, usage }
  }

  throw new Error(`Пустой ответ от Ollama API: ${JSON.stringify(data)}`)
}

async function postJson<T>(params: {
  url: string
  body: unknown
  signal: AbortSignal
  headers?: Record<string, string>
  disallowRedirects?: boolean
}): Promise<T> {
  const {
    url,
    body,
    signal,
    headers = {},
    disallowRedirects = false,
  } = params

  const response = disallowRedirects
    ? await pinnedFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        disallowRedirects: true,
        label: 'Custom LLM URL',
      })
    : await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
        redirect: 'follow',
      })

  const text = await response.text()

  if (!response.ok) {
    throw new LlmHttpError(`HTTP ${response.status}: ${text}`, response.status, text)
  }

  if (!text) {
    throw new Error('Пустой HTTP-ответ от LLM API')
  }

  try {
    return JSON.parse(text) as T
  }
  catch {
    throw new Error(`LLM API вернул не JSON: ${text}`)
  }
}

function toOpenAiMessages(messages: ModelMessage[]): OpenAiChatMessage[] {
  return messages.map((message: ModelMessage) => {
    const role = normalizeOpenAiRole(message.role)

    return {
      role,
      content: message.jpegImages?.length
        ? [{ type: 'text', text: contentToText(message.content) }, ...message.jpegImages.map(data => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${data}` } }))]
        : contentToText(message.content),
    }
  })
}

function toOllamaMessages(messages: ModelMessage[]) {
  return messages.map((message: ModelMessage) => {
    const role = normalizeOllamaRole(message.role)

    return {
      role,
      content: contentToText(message.content),
      images: message.jpegImages,
    }
  })
}

function toGeminiMessages(messages: ModelMessage[]): {
  systemText: string
  contents: GeminiContent[]
} {
  const systemParts: string[] = []
  const contents: GeminiContent[] = []

  for (const message of messages) {
    const text = contentToText(message.content)

    if (!text) {
      continue
    }

    if (message.role === 'system') {
      systemParts.push(text)
      continue
    }

    contents.push({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text }, ...(message.jpegImages ?? []).map(data => ({ inlineData: { mimeType: 'image/jpeg', data } }))],
    })
  }

  return {
    systemText: systemParts.join('\n\n'),
    contents,
  }
}

function contentToText(content: unknown): string {
  if (content == null) {
    return ''
  }

  if (typeof content === 'string') {
    return content
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (part == null)
          return ''

        if (typeof part === 'string')
          return part

        const obj = part as Record<string, unknown>

        if (obj.type === 'text')
          return obj.text ?? ''

        if ('text' in obj)
          return obj.text ?? ''

        if (obj.type === 'image')
          return '[image omitted]'

        if (obj.type === 'file')
          return '[file omitted]'

        return ''
      })
      .join('')
  }

  if (typeof content === 'object') {
    const obj = content as Record<string, unknown>

    if ('text' in obj) {
      return String(obj.text ?? '')
    }

    return JSON.stringify(content)
  }

  return String(content)
}

function normalizeOpenAiRole(role: string): OpenAiChatMessage['role'] {
  if (role === 'system')
    return 'system'

  if (role === 'assistant')
    return 'assistant'

  if (role === 'tool')
    return 'tool'

  return 'user'
}

function normalizeOllamaRole(role: string): 'system' | 'user' | 'assistant' {
  if (role === 'system')
    return 'system'

  if (role === 'assistant')
    return 'assistant'

  return 'user'
}

function isOllamaNativeUrl(url: string): boolean {
  const normalized = url.toLowerCase()

  if (normalized.includes('/v1')) {
    return false
  }

  return (
    normalized.includes(':11434')
    || normalized.endsWith('/api/chat')
    || normalized.includes('/api/chat?')
  )
}

function isGeminiNativeUrl(url: string): boolean {
  const normalized = url.toLowerCase()

  return (
    normalized.includes('generativelanguage.googleapis.com')
    || normalized.includes(':generatecontent')
  )
}

function buildOpenAiChatCompletionsUrl(baseUrl: string): string {
  const url = stripTrailingSlash(baseUrl)

  if (url.endsWith('/chat/completions'))
    return url

  if (url.endsWith('/responses'))
    return `${url.slice(0, -'/responses'.length)}/chat/completions`

  if (/\/v\d+(?:beta)?$/i.test(url))
    return `${url}/chat/completions`

  return `${url}/v1/chat/completions`
}

function buildGeminiGenerateContentUrl(baseUrl: string, modelName: string): string {
  let url = stripTrailingSlash(baseUrl)

  if (!url.includes(':generateContent')) {
    if (!/\/v1(?:beta|alpha)?$/i.test(url) && !url.endsWith('/models')) {
      url = `${url}/v1beta`
    }

    const modelPath = modelName.startsWith('models/')
      ? modelName
      : `models/${modelName}`

    if (url.endsWith('/models')) {
      url = `${url}/${modelName}:generateContent`
    }
    else {
      url = `${url}/${modelPath}:generateContent`
    }
  }

  return url
}

function buildOllamaChatUrl(baseUrl: string): string {
  let url = stripTrailingSlash(baseUrl)

  if (url.endsWith('/api/chat'))
    return url

  if (url.endsWith('/v1'))
    url = url.slice(0, -'/v1'.length)

  return `${url}/api/chat`
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function isProbablyUnsupportedParameterError(error: unknown): boolean {
  const err = error as { message?: string, body?: string }
  const message = [
    err?.message,
    err?.body,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase()

  return (
    message.includes('unsupported parameter')
    || message.includes('unknown name')
    || message.includes('unknown field')
    || message.includes('unrecognized request argument')
    || message.includes('invalid json payload')
    || message.includes('response_format')
    || message.includes('responsemime')
    || message.includes('thinkingconfig')
    || message.includes('thinking_config')
    || message.includes('max_tokens')
  )
}
