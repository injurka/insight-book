import type { Generation } from './chatgpt-usage'
import type { LlmAnalysis } from '~/01.shared/types/models'
import { getSystemPrompt } from '@injurka/insight-book-language-utils/analysis-prompt'
import { reactive, readonly } from 'vue'
import { isTauri } from '~/01.shared/lib/env'
import { registerSessionCleanup } from '~/01.shared/lib/session-cleanup'
import { getAppLanguage, offlineService } from '~/01.shared/services/offline.service'
import { LlmAnalysisSchema } from '~/01.shared/types/schemas/analysis.schema'
import { recordUsage, usageSummary } from './chatgpt-usage'

interface Connection {
  session: string
  models: string[]
}

const status = reactive({ connected: false, pending: false, models: [] as string[], error: '' })
const selection = reactive({ model: '', ocr: '', enhanced: '' })
const cache = new Map<string, LlmAnalysis>()
let current: { session: string, scope: string } | undefined
let generation = 0

async function release(session: string) {
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('chatgpt_logout', { session })
}

async function disconnect() {
  generation++
  const previous = current
  current = undefined
  cache.clear()
  Object.assign(status, { connected: false, models: [], error: '' })
  selection.model = ''
  selection.ocr = ''
  selection.enhanced = ''

  if (previous)
    await release(previous.session)
}

registerSessionCleanup(disconnect)

function setDefaults(models: string[]) {
  selection.model = models.includes('gpt-6.1-terra') ? 'gpt-6.1-terra' : ''
  selection.ocr = models.includes('gpt-6.2-sol') ? 'gpt-6.2-sol' : ''
  selection.enhanced = models.includes('gpt-6.3-astra') ? 'gpt-6.3-astra' : ''
}

async function connect() {
  if (!isTauri || current || status.pending)
    return

  const scope = offlineService.getCacheScope()

  if (!scope)
    return

  const attempt = ++generation
  status.pending = true
  status.error = ''

  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const { session, models } = await invoke<Connection>('chatgpt_login', { scope })

    if (generation !== attempt || scope !== offlineService.getCacheScope()) {
      await release(session)

      return
    }

    current = { session, scope }
    setDefaults(models)
    status.models = models
    status.connected = true
  }
  catch (error) {
    if (generation === attempt)
      status.error = error === 'region' ? 'region' : 'login'
  }
  finally {
    status.pending = false
  }
}

export const chatgpt = {
  status: readonly(status),
  selection,
  connect,
  disconnect,
  usage: (days: number, group: 'model' | 'feature') => usageSummary(offlineService.getCacheScope(), days, group),
}

async function generate(
  scope: string,
  model: string,
  feature: string,
  args: Record<string, unknown>,
  check: () => void,
) {
  const { invoke } = await import('@tauri-apps/api/core')
  check()
  const start = performance.now()
  const result = await invoke<Generation>('chatgpt_analysis', { ...args, model })
  recordUsage(
    scope,
    model,
    feature,
    result,
    performance.now() - start,
  )
  check()

  return result.text
}

function analysisError(error: unknown) {
  if (error === 'limit' || error === 'region')
    return error

  return error === 'permission' ? 'expired' : 'failed'
}

export async function analyzeWithChatGPT(
  type: 'word' | 'sentence',
  text: string,
  language: string,
  context?: string,
  signal?: AbortSignal,
) {
  const model = selection.model
  const active = current

  if (!active || !model)
    return

  const target = getAppLanguage()
  function check() {
    signal?.throwIfAborted()

    if (active !== current || active?.scope !== offlineService.getCacheScope() || target !== getAppLanguage() || selection.model !== model)
      throw new DOMException('Session changed', 'AbortError')
  }
  check()
  const key = JSON.stringify([type, model, text, language, target, context])
  const cached = cache.get(key)

  if (cached)
    return cached

  try {
    const result = await generate(
      active.scope,
      model,
      type,
      {
        session: active.session,
        instructions: getSystemPrompt(language, target, type),
        input: `Текст: ${text}${context ? `\nКонтекст: ${context}` : ''}`,
      },
      check,
    )
    const data = LlmAnalysisSchema.parse(JSON.parse(result))

    if (!data.translation.trim())
      throw new Error('Empty translation')

    if (cache.size >= 300)
      cache.delete(cache.keys().next().value!)

    cache.set(key, data)
    status.error = ''

    return data
  }
  catch (error) {
    check()
    status.error = analysisError(error)
    throw new Error('ChatGPT analysis failed')
  }
}

interface PromptMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  jpegImages?: string[]
}

export function deviceTextSession(feature = 'generate') {
  const active = current
  const slot = feature === 'ocr' || feature === 'enhanced' ? feature : 'model'
  const model = selection[slot]

  if (!active || !model)
    return

  function check(signal?: AbortSignal | null) {
    signal?.throwIfAborted()

    if (active !== current || active?.scope !== offlineService.getCacheScope() || selection[slot] !== model)
      throw new DOMException('Session changed', 'AbortError')
  }

  return {
    model,
    check,
    async generate(messages: PromptMessage[], signal?: AbortSignal | null) {
      check(signal)
      const instructions = messages.filter(m => m.role === 'system').map(m => m.content).join('\n')
      const turns = messages.filter(m => m.role !== 'system')
      const input = turns.pop()?.content ?? ''
      const history = turns.map(({ role, content }) => ({ role, content }))
      const images = messages.flatMap(m => m.jpegImages ?? []).map(data => `data:image/jpeg;base64,${data}`)

      try {
        const text = await generate(
          active.scope,
          model,
          feature,
          {
            session: active.session,
            instructions,
            input,
            images,
            history,
          },
          () => check(signal),
        )
        status.error = ''

        return text
      }
      catch (error) {
        check(signal)
        status.error = analysisError(error)
        throw new Error('ChatGPT generation failed')
      }
    },
  }
}
