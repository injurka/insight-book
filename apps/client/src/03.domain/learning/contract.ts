import type { LearningFeed, LearningRecord, ReadingProfile } from '@injurka/insight-book-contracts'
import type { Book } from '~/01.shared/types/models'

export interface ILearningRepository {
  books: () => Promise<Book[]>
  book: (id: number, signal?: AbortSignal) => Promise<Book | null>
  canRead: (book: Pick<Book, 'id' | 'type'>, page: number) => Promise<boolean>
  feed: (language: string, signal?: AbortSignal) => Promise<LearningFeed>
  vocabulary: (id: number, signal?: AbortSignal) => Promise<ReadingProfile>
  load: (plugin: string, signal?: AbortSignal) => Promise<LearningRecord>
  save: (plugin: string, body: LearningRecord, signal?: AbortSignal) => Promise<LearningRecord & { saved: boolean }>
}
