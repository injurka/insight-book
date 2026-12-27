import type { IQuizRepository } from '../contract'
import { z } from 'zod'
import { api } from '~/00.infrastructure/http/api.service'
import { applyAcl } from '~/01.shared/lib/acl'
import { QuizLevelSchema, QuizQuestionsResponseSchema, QuizSubmitResponseSchema } from '~/01.shared/types/schemas/quiz.schema'

export class DefaultQuizRepository implements IQuizRepository {
  async getLevels(lang: string) {
    const raw = await api.quiz.getLevels(lang)

    return applyAcl(z.array(QuizLevelSchema), raw, 'quiz.getLevels()')
  }

  async generate(lang: string, level: string) {
    const raw = await api.quiz.generate(lang, level)

    return applyAcl(QuizQuestionsResponseSchema, raw, 'quiz.generate()')
  }

  async submit(lang: string, level: string, scorePct: number) {
    const raw = await api.quiz.submit(lang, level, scorePct)

    return applyAcl(QuizSubmitResponseSchema, raw, 'quiz.submit()')
  }
}

export const quizRepository: IQuizRepository = new DefaultQuizRepository()
