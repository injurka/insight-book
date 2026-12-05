import { LlmAnalysisSchema, serializeWordAnalysis } from '@injurka/insight-book-contracts'
import { decompressData } from './compression'
import { isOldFormatAnalysis } from './helpers'

export function readWordAnalysisRevision(payload: Buffer | null | undefined) {
  if (!payload)
    return null

  try {
    const raw: unknown = JSON.parse(decompressData(payload))

    if (isOldFormatAnalysis(raw))
      return null

    const analysis = LlmAnalysisSchema.parse(raw)

    if (!analysis.translation.trim())
      return null

    const revision = new Bun.CryptoHasher('sha256').update(serializeWordAnalysis(analysis)).digest('hex')

    return { analysis, revision }
  }
  catch {
    return null
  }
}
