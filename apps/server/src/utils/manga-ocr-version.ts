import { normalizeLanguageCode } from '@injurka/insight-book-language-utils'

export function mangaOcrVersion(book: { language: string, textDirection: string | null }, config: { model?: string, refinementModel?: string }) {
  return JSON.stringify(['pixels-v2', normalizeLanguageCode(book.language), book.textDirection || 'auto', config.model, config.refinementModel])
}
