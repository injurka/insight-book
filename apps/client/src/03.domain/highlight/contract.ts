import type { Highlight, LlmAnalysis } from '~/01.shared/types/models'

export interface IHighlightsRepository {
  list: (bookId?: number) => Promise<Highlight[]>
  create: (data: {
    bookId: number
    text: string
    color: string
    mangaAnchor?: string | null
    pageNum: number
    chapter?: string | null
    translation?: string | null
    note?: string | null
    analysisData?: LlmAnalysis | null
  }) => Promise<Highlight>
  update: (id: number, data: Partial<Highlight>) => Promise<Highlight>
  delete: (id: number) => Promise<{ success: boolean }>
  saveLocalHighlights: (bookId: number, highlights: Highlight[]) => Promise<void>
}
