import type { z } from 'zod'
import type { QuizLevelDomain, QuizQuestionsResponseSchema } from '~/01.shared/types/schemas/quiz.schema'

export type QuizQuestionsResponseDomain = z.infer<typeof QuizQuestionsResponseSchema>

export interface IQuizRepository {
  getLevels: (lang: string) => Promise<QuizLevelDomain[]>
  generate: (lang: string, level: string) => Promise<QuizQuestionsResponseDomain>
  submit: (lang: string, level: string, scorePct: number) => Promise<{ success: boolean, score: number, starsEarned: number, isPassed: boolean, nextLevelUnlocked: boolean, nextLevelValue: string | null }>
}
