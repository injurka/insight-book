export interface BookCacheStat {
  title: string
  totalPages: number
  cachedPages: number[]
  analysesCount: number
  sizeBytes: number
  imagesCount: number
  ttsCount: number
  dictPagesCount: number
}

export interface CacheStatsSummary {
  bookStats: Record<number, BookCacheStat>
  totalDictionaryWords: number
  totalSizeBytes: number
}

export interface MangaCacheRequirements {
  pages?: number[]
  images: boolean
  ocr: boolean
}
