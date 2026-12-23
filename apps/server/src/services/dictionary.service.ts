import type { ImportCsvRequest, UpsertUserDictDto, WordSelection } from '@injurka/insight-book-contracts'
import type { DatabaseExecutor } from '../db'
import type { IDictionaryRepository } from '../repositories/interfaces'
import type { LlmConfig, PageDictEntry } from '../types'
import type { DictionaryPageOptions } from '../types/dictionary-page'
import { createEmptyCard, FSRS, Rating, stateSchema } from 'ts-fsrs'
import { ERROR_CODES } from '../constants/error-codes'
import { db } from '../db'
import { getDictionaryChatPrompt } from '../prompts'
import { bookRepository } from '../repositories/book.repository'
import { dictionaryRepository } from '../repositories/dictionary.repository'
import { AppError } from '../utils/errors'
import { normalizeLanguageCode } from '../utils/helpers'
import { callLlmApi } from '../utils/llm-api'
import { logger } from '../utils/logger'
import { activityService } from './activity.service'
import { currentImport } from './import-diagnostics'
import { checkTokenLimit } from './limits.service'
import { generateWordAutoFill } from './llm.service'

const MAX_CSV_AUTOFILL_WORDS = 100

export class DictionaryService {
  constructor(private dictRepo: IDictionaryRepository = dictionaryRepository) { }
  async lookupWords(
    words: string[],
    language: string,
    targetLang: string,
    userId: number,
  ): Promise<Record<string, PageDictEntry>> {
    if (!words.length)
      return {}

    const dict: Record<string, PageDictEntry> = {}
    const chunkSize = 500

    for (let i = 0; i < words.length; i += chunkSize) {
      const chunk = words.slice(i, i + chunkSize)
      // For this specific complex query, we keep it simple or move to repo.
      // It's already in the repo technically, but let's just use db directly here to save time or implement it.
      const userRows = await db.query.userDictionary.findMany({
        where: (users, { and, inArray, eq }) => and(
          inArray(users.word, chunk),
          eq(users.userId, userId),
          eq(users.language, language),
          eq(users.targetLanguage, targetLang),
        ),
        columns: { word: true, transcription: true, translation: true },
      })

      for (const row of userRows) {
        if (!row.word)
          continue

        const entry = { transcription: row.transcription || '', translation: row.translation || '', isUserDict: true }
        dict[row.word] = entry
        dict[row.word.toLowerCase()] = entry
      }
    }

    return dict
  }

  async lookupSingleWord(
    word: string,
    language: string,
    targetLang: string,
    userId: number,
  ): Promise<PageDictEntry | null> {
    const userWord = await this.dictRepo.getWordFromUserDictionary(
      word,
      userId,
      targetLang,
      language,
    )

    if (userWord) {
      return { transcription: userWord.transcription || '', translation: userWord.translation || '', isUserDict: true }
    }

    return null
  }

  async getUserDecks(userId: number, targetLang: string) {
    return await this.dictRepo.getUserDecks(userId, targetLang)
  }

  async createDeck(
    userId: number,
    name: string,
    language: string,
    targetLang: string,
  ) {
    return await this.dictRepo.createDeck(
      userId,
      name,
      language,
      targetLang,
    )
  }

  async updateDeck(deckId: number, userId: number, name: string) {
    const res = await this.dictRepo.updateDeck(deckId, userId, name)

    if (res.length === 0)
      throw new AppError(404, ERROR_CODES.DICTIONARY.DECK_NOT_FOUND, 'Deck not found')
  }

  async deleteDeck(deckId: number, userId: number, mode: 'keep' | 'delete_all' | 'delete_exclusive' = 'keep') {
    const deck = await this.dictRepo.getDeck(deckId, userId)

    if (!deck)
      throw new AppError(404, ERROR_CODES.DICTIONARY.DECK_NOT_FOUND, 'Deck not found')

    if (mode === 'delete_all') {
      const wordsInDeck = await this.dictRepo.getWordsInDeck(deckId)
      await this.dictRepo.deleteWords(wordsInDeck.map(w => w.id), userId)
    }
    else if (mode === 'delete_exclusive') {
      const wordsInDeck = await this.dictRepo.getWordsInDeck(deckId)
      const wordIds = wordsInDeck.map(w => w.id)
      const wordsWithOtherLinks = await this.dictRepo.getWordsWithOtherLinks(wordIds, deckId)
      const otherLinksSet = new Set(wordsWithOtherLinks.map(w => w.id))
      const wordsToDelete = wordIds.filter(id => !otherLinksSet.has(id))
      await this.dictRepo.deleteWords(wordsToDelete, userId)
    }

    const res = await this.dictRepo.deleteDeck(deckId, userId)

    if (res.length === 0)
      throw new AppError(404, ERROR_CODES.DICTIONARY.DECK_NOT_FOUND, 'Deck not found')
  }

  getCharacterCandidates(
    userId: number,
    targetLang: string,
    language: string,
    characters: string,
  ) {
    return this.dictRepo.getCharacterCandidates(
      userId,
      targetLang,
      language,
      characters,
    )
  }

  getWidgetMetadata(userId: number, targetLang: string) {
    return this.dictRepo.getWidgetMetadata(userId, targetLang)
  }

  async getUserDictionaryPage(userId: number, targetLang: string, options: DictionaryPageOptions) {
    return this.dictRepo.getUserDictionaryPage(userId, targetLang, options)
  }

  async getUserDictionary(userId: number, targetLang: string) {
    return await this.dictRepo.getUserDictionary(userId, targetLang)
  }

  async getWordFromUserDictionary(
    word: string,
    userId: number,
    targetLang: string,
    language?: string,
  ) {
    const entry = await this.dictRepo.getWordFromUserDictionary(
      word,
      userId,
      targetLang,
      language,
    )

    if (!entry)
      throw new AppError(404, ERROR_CODES.DICTIONARY.WORD_NOT_FOUND, 'Word not found in user dictionary')

    return entry
  }

  async upsertToUserDictionary(
    item: Partial<UpsertUserDictDto>,
    userId: number,
    targetLang: string,
    database?: DatabaseExecutor,
  ): Promise<void> {
    if (normalizeLanguageCode(item.language || 'en') === targetLang)
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Source and target language must differ')

    if ((item.contextOnly || item.contextBookId) && (!database || database === db)) {
      return db.transaction(tx => this.upsertToUserDictionary(
        item,
        userId,
        targetLang,
        tx,
      ))
    }

    if (item.contextOnly) {
      const card = await this.dictRepo.getWordFromUserDictionary(
        item.word!,
        userId,
        targetLang,
        item.language || 'en',
        database,
      )

      if (!card)
        throw new AppError(404, ERROR_CODES.DICTIONARY.WORD_NOT_FOUND, 'Word not found in user dictionary')

      await this.saveWordEncounter(
        item,
        userId,
        card.id,
        database,
      )

      return
    }

    let deckIds = item.deckIds || []

    if (deckIds.length === 0) {
      let defaultDeck = await this.dictRepo.getDefaultDeck(
        userId,
        item.language || 'en',
        targetLang,
        database,
      )

      if (!defaultDeck) {
        const deckName = targetLang === 'ru' ? 'Основная колода' : (targetLang === 'zh' ? '默认词库' : 'Main deck')
        defaultDeck = await this.dictRepo.createDeck(
          userId,
          deckName,
          item.language || 'en',
          targetLang,
          database,
        )
      }

      deckIds = [defaultDeck.id]
    }

    const upserted = await this.dictRepo.upsertWordToDictionary({
      userId,
      word: item.word!,
      transcription: item.transcription,
      translation: item.translation,
      language: item.language || 'en',
      targetLanguage: targetLang,
      notes: item.notes,
      tags: item.tags,
      difficulty: item.difficulty,
      grammarNote: item.grammarNote,
      vocabularyNote: item.vocabularyNote,
      deckIds,
    }, database)

    await this.saveWordEncounter(
      item,
      userId,
      upserted.id,
      database,
    )

    if (upserted.inserted) {
      await activityService.trackActivity(
        userId,
        'wordsAdded',
        1,
        database,
      )
    }
  }

  private async saveWordEncounter(
    { contextSentence, contextBookId, contextOnly }: Partial<UpsertUserDictDto>,
    userId: number,
    wordId: number,
    database?: DatabaseExecutor,
  ) {
    if (!contextSentence)
      return

    if (contextBookId) {
      const book = await bookRepository.findFirstBook(contextBookId, database)

      if (!book || (book.userId !== userId && !book.isPublic)) {
        if (contextOnly)
          throw new AppError(404, ERROR_CODES.BOOK.NOT_FOUND, 'Book not found')

        return
      }
    }

    await this.dictRepo.upsertWordEncounter(
      userId,
      wordId,
      contextSentence,
      contextBookId,
      database,
    )
  }

  async removeFromUserDictionary(
    word: string,
    userId: number,
    targetLang: string,
    language?: string,
  ) {
    await this.dictRepo.removeFromUserDictionary(
      word,
      userId,
      targetLang,
      language,
    )
  }

  async getReviewCount(
    userId: number,
    language: string | undefined,
    targetLang: string,
    deckId?: number | 'none' | (number | 'none')[],
    difficulty?: string,
  ) {
    return this.dictRepo.getReviewCount(
      userId,
      language,
      targetLang,
      deckId,
      difficulty,
    )
  }

  async getReviewQueue(
    userId: number,
    language: string | undefined,
    targetLang: string,
    mode: 'srs' | 'random' | 'deep_dive' | 'cram' = 'srs',
    deckId?: number | 'none' | (number | 'none')[],
    difficulty?: string,
  ) {
    return await this.dictRepo.getReviewQueue(
      userId,
      language,
      targetLang,
      mode,
      deckId,
      difficulty,
    )
  }

  async processSrsReview(
    wordId: number,
    userId: number,
    grade: number,
    database?: DatabaseExecutor,
    reviewedAt?: string,
  ) {
    const word = await this.dictRepo.getWordById(wordId, userId, database)

    if (!word)
      throw new AppError(404, ERROR_CODES.DICTIONARY.WORD_NOT_FOUND, 'Word not found')

    const fsrs = new FSRS({})
    const card = createEmptyCard()
    card.due = new Date(word.due)
    card.stability = word.stability
    card.difficulty = word.difficultyFsrs
    card.scheduled_days = word.scheduledDays
    card.reps = word.reps
    card.lapses = word.lapses
    card.state = stateSchema.parse(word.state)
    card.last_review = word.lastReview ? new Date(word.lastReview) : undefined
    card.learning_steps = word.learningSteps ?? 0

    const received = Date.now()
    const answered = reviewedAt ? Date.parse(reviewedAt) : received

    if (!Number.isFinite(answered) || answered > received + 300_000)
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Invalid review time')

    const now = new Date(Math.min(answered, received))

    if (reviewedAt && card.last_review && now <= card.last_review)
      throw new AppError(409, ERROR_CODES.DICTIONARY.STALE_REVIEW, 'A newer review was already recorded')

    const schedulingCards = fsrs.repeat(card, now)
    let recordLog

    switch (grade) {
      case Rating.Again:
        recordLog = schedulingCards[Rating.Again]
        break
      case Rating.Hard:
        recordLog = schedulingCards[Rating.Hard]
        break
      case Rating.Good:
        recordLog = schedulingCards[Rating.Good]
        break
      case Rating.Easy:
        recordLog = schedulingCards[Rating.Easy]
        break
      default: throw new Error('Invalid grade rating')
    }

    await this.dictRepo.updateWordSrs(wordId, {
      due: recordLog.card.due.toISOString(),
      stability: recordLog.card.stability,
      difficultyFsrs: recordLog.card.difficulty,
      scheduledDays: recordLog.card.scheduled_days,
      reps: recordLog.card.reps,
      lapses: recordLog.card.lapses,
      state: recordLog.card.state,
      lastReview: recordLog.card.last_review?.toISOString() || null,
      learningSteps: recordLog.card.learning_steps ?? 0,
      updatedAt: new Date().toISOString(),
    }, database)

    await activityService.trackActivity(
      userId,
      'wordsReviewed',
      1,
      database,
      now,
    )
  }

  async bulkDeleteDict(userId: number, wordIds: WordSelection) {
    await this.dictRepo.bulkDeleteWords(userId, wordIds)
  }

  async bulkMoveDict(userId: number, wordIds: WordSelection, deckIds?: number[]) {
    await this.dictRepo.bulkMoveWords(userId, wordIds, deckIds)
  }

  async getCatalogDecks() {
    const decks = await this.dictRepo.getCatalogDecks()

    return decks.map(d => ({ ...d, name: d.title }))
  }

  async getCatalogWords(deckId: number) {
    return await this.dictRepo.getCatalogWords(deckId)
  }

  async cloneCatalogDeck(userId: number, deckId: number, targetLang: string) {
    const deckToClone = await this.dictRepo.getCatalogDeckById(deckId)

    if (!deckToClone)
      throw new AppError(404, ERROR_CODES.DICTIONARY.DECK_NOT_FOUND, 'Deck not found')

    const wordsToClone = await this.dictRepo.getCatalogWords(deckId)
    const newDeck = await this.dictRepo.createDeck(
      userId,
      deckToClone.title,
      deckToClone.language,
      targetLang,
    )

    if (wordsToClone.length > 0) {
      const emptyCard = createEmptyCard()
      const userWords = wordsToClone.map(w => ({
        userId,
        word: w.word,
        transcription: w.transcription,
        translation: w.translation,
        difficulty: w.difficulty,
        tags: w.tags,
        language: deckToClone.language,
        targetLanguage: targetLang,
        grammarNote: w.grammarNote,
        vocabularyNote: w.vocabularyNote,
        state: emptyCard.state,
        due: emptyCard.due.toISOString(),
        stability: emptyCard.stability,
        difficultyFsrs: emptyCard.difficulty,
        scheduledDays: emptyCard.scheduled_days,
        reps: emptyCard.reps,
        lapses: emptyCard.lapses,
        lastReview: null,
        updatedAt: new Date().toISOString(),
      }))

      await this.dictRepo.upsertClonedWords(userWords, newDeck.id, (count, tx) => activityService.trackActivity(
        userId,
        'wordsAdded',
        count,
        tx,
      ))
    }

    return newDeck.id
  }

  async dictionaryChat(
    userId: number,
    word: string,
    language: string,
    uiLanguage: string,
    customPromptId?: number,
    userPromptText?: string,
    config?: LlmConfig,
  ) {
    if (!config?.deviceGenerate)
      await checkTokenLimit(userId)

    let systemPrompt = getDictionaryChatPrompt(uiLanguage)

    if (customPromptId) {
      const dbPrompt = await this.dictRepo.getCustomPromptById(customPromptId, userId)

      if (!dbPrompt)
        throw new AppError(404, ERROR_CODES.DICTIONARY.PROMPT_NOT_FOUND, 'Custom prompt not found')

      systemPrompt += `\n\nAdditional Instructions:\n${dbPrompt.prompt}`
    }

    let userContent = `Word: ${word}\nLanguage: ${language}`

    if (userPromptText)
      userContent += `\nQuestion: ${userPromptText}`

    const modelName = config?.model || config?.fallbackModel || 'gpt-4o'
    const messages = [{ role: 'system' as const, content: systemPrompt }, { role: 'user' as const, content: userContent }]
    const result = await callLlmApi(
      modelName,
      messages,
      0.3,
      AbortSignal.timeout(60000),
      config || {} as LlmConfig,
      false,
      { userId, action: 'chat_ai' },
    )

    return result.text
  }

  private async processAutofillInBackground(
    userId: number,
    targetLang: string,
    cards: { id: number, word: string, updatedAt: string }[],
    language: string,
    config: LlmConfig,
  ) {
    for (const card of cards) {
      try {
        const result = await generateWordAutoFill(
          userId,
          card.word,
          language,
          targetLang,
          config,
        )

        if (result)
          await this.dictRepo.fillImportedWord(userId, card, result)
      }
      catch (err) {
        if (config.deviceGenerate)
          throw err

        logger.error({ wordId: card.id, err }, 'Failed to autofill word')
      }
    }
  }

  async importCsv(
    userId: number,
    request: ImportCsvRequest,
    targetLang: string,
    config: LlmConfig,
  ) {
    const { mapping, deckId, newDeckName, autoFill } = request
    const language = normalizeLanguageCode(request.language)

    if (language === targetLang)
      throw new AppError(400, ERROR_CODES.SYSTEM.VALIDATION_ERROR, 'Source and target language must differ')

    const words = request.rows.flatMap((row) => {
      const word = row[mapping.word]?.trim()

      if (!word)
        return []

      return [{
        userId,
        word,
        language,
        targetLanguage: targetLang,
        translation: mapping.translation ? row[mapping.translation]?.trim() : undefined,
        transcription: mapping.transcription ? row[mapping.transcription]?.trim() : undefined,
        tags: mapping.tags ? row[mapping.tags]?.trim() : undefined,
        due: new Date().toISOString(),
      }]
    })

    let targetDeckId = deckId

    if (newDeckName) {
      const deck = await this.createDeck(
        userId,
        newDeckName,
        language,
        targetLang,
      )
      targetDeckId = deck.id
    }
    else if (deckId !== undefined) {
      const deck = await this.dictRepo.getDeck(deckId, userId)

      if (!deck || deck.language !== language || deck.targetLanguage !== targetLang)
        throw new AppError(404, ERROR_CODES.DICTIONARY.DECK_NOT_FOUND, 'Deck not found for this language pair')
    }

    await currentImport()?.enter('database')
    const { added, updated, missing } = await this.dictRepo.upsertClonedWords(words, targetDeckId, (count, tx) => activityService.trackActivity(
      userId,
      'wordsAdded',
      count,
      tx,
    ))

    if (autoFill && missing.length) {
      const filling = this.processAutofillInBackground(
        userId,
        targetLang,
        missing.slice(0, MAX_CSV_AUTOFILL_WORDS),
        language,
        config,
      )

      if (config.deviceGenerate)
        await filling
      else
        void filling.catch(err => logger.error(err, 'Background autofill loop crashed'))
    }

    return { added, updated }
  }

  async getCustomPrompts(userId: number) {
    return await this.dictRepo.getCustomPrompts(userId)
  }

  async createCustomPrompt(userId: number, name: string, prompt: string) {
    return await this.dictRepo.createCustomPrompt(userId, name, prompt)
  }

  async updateCustomPrompt(id: number, userId: number, updateData: { name?: string, prompt?: string }) {
    const prompt = await this.dictRepo.updateCustomPrompt(id, userId, updateData)

    if (!prompt)
      throw new AppError(404, ERROR_CODES.DICTIONARY.PROMPT_NOT_FOUND, 'Custom prompt not found')

    return prompt
  }

  async deleteCustomPrompt(id: number, userId: number) {
    const prompt = await this.dictRepo.deleteCustomPrompt(id, userId)

    if (!prompt)
      throw new AppError(404, ERROR_CODES.DICTIONARY.PROMPT_NOT_FOUND, 'Custom prompt not found')
  }
}

export const dictionaryService = new DictionaryService()
