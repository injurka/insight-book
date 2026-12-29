import type { LlmAnalysis } from '~/01.shared/types/models'
import { ANALYSIS_CACHE_VERSION } from '@injurka/insight-book-contracts'
import { getAppLanguage, getCacheScope, runWithQuotaRecovery, safeRead } from './cache-context'
import { cloneForStorage, estimateValueBytes, offlineDb } from './offline-db'
import { deleteTracked, putTracked } from './offline-quota'

const L1_ANALYSIS_MAX_SIZE = 100
const l1AnalysisCache = new Map<string, LlmAnalysis>()

function buildL1AnalysisKey(
  scope: string,
  srcLang: string,
  targetLang: string,
  normalizedText: string,
): string {
  return `${scope}|${srcLang}|${targetLang}|${normalizedText}`
}

function getL1Analysis(key: string): LlmAnalysis | null {
  if (!l1AnalysisCache.has(key))
    return null

  const val = l1AnalysisCache.get(key)!
  l1AnalysisCache.delete(key)
  l1AnalysisCache.set(key, val)

  return val
}

function setL1Analysis(key: string, analysis: LlmAnalysis): void {
  if (l1AnalysisCache.has(key)) {
    l1AnalysisCache.delete(key)
  }
  else if (l1AnalysisCache.size >= L1_ANALYSIS_MAX_SIZE) {
    const oldestKey = l1AnalysisCache.keys().next().value

    if (oldestKey !== undefined)
      l1AnalysisCache.delete(oldestKey)
  }

  l1AnalysisCache.set(key, analysis)
}

function groupTextsByNormalized(texts: string[]): Map<string, string[]> {
  const textsByNorm = new Map<string, string[]>()

  for (const text of texts) {
    const normalizedText = text.trim().toLowerCase()

    if (!normalizedText)
      continue

    const list = textsByNorm.get(normalizedText)

    if (list)
      list.push(text)
    else
      textsByNorm.set(normalizedText, [text])
  }

  return textsByNorm
}

function resolveL1AnalysisHits(
  textsByNorm: Map<string, string[]>,
  scope: string,
  normalizedSrc: string,
  targetLang: string,
  result: Map<string, LlmAnalysis>,
): string[] {
  const missingNorms: string[] = []

  for (const [normalizedText, originalTexts] of textsByNorm) {
    const l1Hit = getL1Analysis(buildL1AnalysisKey(
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    ))

    if (l1Hit)
      originalTexts.forEach(text => result.set(text, l1Hit))
    else
      missingNorms.push(normalizedText)
  }

  return missingNorms
}

export const analysisCache = {
  clearMemoryCache(): void {
    l1AnalysisCache.clear()
  },

  async saveAnalysis(
    text: string,
    analysis: LlmAnalysis,
    srcLang?: string,
    targetLang = getAppLanguage(),
  ) {
    if (!text || !analysis)
      return false

    const scope = getCacheScope()

    if (!scope)
      return false

    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const normalizedText = text.trim().toLowerCase()
    const cloned = cloneForStorage(analysis)
    const sizeBytes = estimateValueBytes(cloned)
    const now = Date.now()

    const saved = await runWithQuotaRecovery(
      scope,
      sizeBytes,
      () => putTracked(offlineDb.analyses, {
        scope,
        srcLang: normalizedSrc,
        targetLang,
        normalizedText,
        version: ANALYSIS_CACHE_VERSION,
        analysis: cloned,
        sizeBytes,
        updatedAt: now,
        accessedAt: now,
      }),
      true,
    )

    if (saved) {
      setL1Analysis(buildL1AnalysisKey(
        scope,
        normalizedSrc,
        targetLang,
        normalizedText,
      ), cloned)
    }

    return saved
  },

  async saveAnalyses(items: { sentence: string, analysis: LlmAnalysis }[], language: string, targetLang: string) {
    const scope = getCacheScope()

    if (!scope)
      return false

    const srcLang = language.trim().toLowerCase()
    const now = Date.now()
    const unique = new Map(items.map(item => [item.sentence.trim().toLowerCase(), item.analysis]))
    const rows = [...unique].map(([normalizedText, value]) => {
      const analysis = cloneForStorage(value)

      return {
        scope,
        srcLang,
        targetLang,
        normalizedText,
        version: ANALYSIS_CACHE_VERSION,
        analysis,
        sizeBytes: estimateValueBytes(analysis),
        accessedAt: now,
        updatedAt: now,
      }
    })
    const saved = await runWithQuotaRecovery(
      scope,
      rows.reduce((sum, row) => sum + row.sizeBytes, 0),
      () => putTracked(offlineDb.analyses, rows),
      true,
    )

    if (saved) {
      for (const row of rows) {
        setL1Analysis(buildL1AnalysisKey(
          scope,
          srcLang,
          targetLang,
          row.normalizedText,
        ), row.analysis)
      }
    }

    return saved
  },

  async getAnalysis(text: string, srcLang?: string): Promise<LlmAnalysis | null> {
    if (!text)
      return null

    const scope = getCacheScope()

    if (!scope)
      return null

    const targetLang = getAppLanguage()
    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const normalizedText = text.trim().toLowerCase()
    const l1Key = buildL1AnalysisKey(
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    )

    const l1Hit = getL1Analysis(l1Key)

    if (l1Hit)
      return l1Hit

    const row = await safeRead(() => offlineDb.analyses.get([scope, normalizedSrc, targetLang, normalizedText]), () => deleteTracked(offlineDb.analyses, [scope, normalizedSrc, targetLang, normalizedText], scope))

    if (!row)
      return null

    setL1Analysis(l1Key, row.analysis)
    void offlineDb.analyses.update([scope, normalizedSrc, targetLang, normalizedText], { accessedAt: Date.now() }).catch(() => {})

    return row.analysis
  },

  async getAnalyses(texts: string[], srcLang?: string, persistedOnly = false): Promise<Map<string, LlmAnalysis>> {
    const scope = texts.length > 0 ? getCacheScope() : null

    if (!scope)
      return new Map()

    const targetLang = getAppLanguage()
    const normalizedSrc = (srcLang || 'any').toLowerCase().trim()
    const result = new Map<string, LlmAnalysis>()
    const textsByNorm = groupTextsByNormalized(texts)
    const missingNorms = persistedOnly
      ? [...textsByNorm.keys()]
      : resolveL1AnalysisHits(
          textsByNorm,
          scope,
          normalizedSrc,
          targetLang,
          result,
        )

    if (missingNorms.length === 0)
      return result

    const keys: Array<[string, string, string, string]> = missingNorms.map(normalizedText => [
      scope,
      normalizedSrc,
      targetLang,
      normalizedText,
    ])
    const rows = await safeRead(() => offlineDb.analyses.bulkGet(keys))

    if (!rows)
      return result

    const now = Date.now()
    const accessedUpdates: Array<{ key: [string, string, string, string], changes: { accessedAt: number } }> = []

    rows.forEach((row, index) => {
      if (!row || (persistedOnly && row.version !== ANALYSIS_CACHE_VERSION))
        return

      const normalizedText = missingNorms[index]
      const l1Key = buildL1AnalysisKey(
        scope,
        normalizedSrc,
        targetLang,
        normalizedText,
      )

      setL1Analysis(l1Key, row.analysis)
      textsByNorm.get(normalizedText)?.forEach(text => result.set(text, row.analysis))
      accessedUpdates.push({ key: keys[index], changes: { accessedAt: now } })
    })

    if (accessedUpdates.length > 0)
      void offlineDb.analyses.bulkUpdate(accessedUpdates).catch(() => {})

    return result
  },
}
