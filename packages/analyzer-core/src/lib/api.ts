import type {
  InsightBookPluginApiFacade,
  PluginLlmGeneratePayload,
} from '@injurka/insight-book-plugin-api'
import { getPluginApi as getGlobalPluginApi } from '@injurka/insight-book-plugin-api'

export interface AnalyzerApiOptions {
  pluginId: string
  defaultAction: string
  defaultVoice?: string
}

function extractLlmData<T>(res: { success: boolean, data?: unknown, text?: string } | null): T | null {
  if (!res?.success)
    return null

  if (res.data !== undefined && res.data !== null)
    return res.data as T

  if (typeof res.text === 'string' && res.text.trim()) {
    try {
      const cleaned = res.text.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim()

      return JSON.parse(cleaned) as T
    }
    catch {
      return null
    }
  }

  return null
}

async function fetchSpeechToTextFallback(fd: FormData): Promise<string> {
  const res = await fetch('/api/tts/transcribe', {
    method: 'POST',
    body: fd,
  })

  if (!res.ok)
    throw new Error(`STT failed with status ${res.status}`)

  const data = await res.json() as { text?: string }

  return data.text?.trim() ?? ''
}

export function createAnalyzerApi(options: AnalyzerApiOptions) {
  const defaultVoice = options.defaultVoice ?? 'default'
  let localPluginApi: InsightBookPluginApiFacade | null = null

  function setLocalPluginApi(api: InsightBookPluginApiFacade): void {
    localPluginApi = api
  }

  function getPluginApi(): InsightBookPluginApiFacade | null {
    return localPluginApi ?? getGlobalPluginApi(options.pluginId) ?? getGlobalPluginApi()
  }

  async function requestLlmGenerate<T = unknown>(params: PluginLlmGeneratePayload, signal?: AbortSignal): Promise<T | null> {
    const api = getPluginApi()
    const payload: PluginLlmGeneratePayload = {
      ...params,
      json: params.json ?? true,
      action: params.action || options.defaultAction,
    }

    if (api?.llm?.generate) {
      const res = await api.llm.generate<T>(payload, { signal })

      return extractLlmData<T>(res)
    }

    if (api?.request) {
      const res = await api.request<{ success: boolean, data?: T, text?: string }>('/api/llm/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload as unknown as Record<string, unknown>,
        withLlm: true,
        signal,
      })

      return extractLlmData<T>(res)
    }

    const res = await fetch('/api/llm/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })

    if (!res.ok)
      throw new Error(`LLM request failed with status ${res.status}`)

    const data = await res.json() as { success: boolean, data?: T, text?: string }

    return extractLlmData<T>(data)
  }

  async function requestSpeechToText(audioBlob: Blob, language?: string): Promise<string> {
    const api = getPluginApi()
    const fd = new FormData()
    fd.append('audio', audioBlob, 'speech.webm')

    if (language && language !== 'auto')
      fd.append('language', language)

    if (api?.request) {
      const res = await api.request<{ text?: string }>('/api/tts/transcribe', {
        method: 'POST',
        body: fd,
        withLlm: true,
      })

      return res.text?.trim() ?? ''
    }

    return fetchSpeechToTextFallback(fd)
  }

  async function requestCachedTtsAudio(text: string, signal?: AbortSignal, voice = defaultVoice): Promise<string | null> {
    const response = await getPluginApi()?.request<{ audioBase64: string | null }>('/api/tts/cache-check', {
      method: 'POST',
      body: { text, voice },
      signal,
      silentErrors: true,
    })

    return response?.audioBase64 ?? null
  }

  async function requestTtsAudio(text: string, signal?: AbortSignal, voice = defaultVoice): Promise<string | null> {
    const api = getPluginApi()
    const payload = { text, voice }

    if (api?.request) {
      const response = await api.request<{ audioBase64?: string | null }>('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload as unknown as Record<string, unknown>,
        signal,
        silentErrors: true,
      })

      return response?.audioBase64 ?? null
    }

    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })

    if (!res.ok)
      return null

    const data = await res.json() as { audioBase64?: string | null }

    return data?.audioBase64 ?? null
  }

  return {
    setLocalPluginApi,
    getPluginApi,
    requestLlmGenerate,
    requestSpeechToText,
    requestCachedTtsAudio,
    requestTtsAudio,
  }
}
