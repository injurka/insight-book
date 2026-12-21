/// <reference lib="webworker" />

import type { BookWorker } from '../services/book-upload-format'
import { extractBookDeckWords } from '../services/book-deck/extract'
import {
  processCbz,
  processDocx,
  processEpub,
  processFb2,
  processHtml,
  processMarkdown,
  processMobi,
  processPdf,
  processSubtitle,
  processTxt,
} from '../services/book-parsers'
import { getBookSentenceCoverage } from '../services/book-sentence-coverage'
import { observeBookWorker } from '../services/import-diagnostics'
import {
  analyzeBookVocabulary,
  tokenizeHtmlPage,
  tokenizeOcrBlocks,
  tokenizePlainText,
} from '../services/nlp.service'
import { extractReadingVocabulary } from '../services/reading-vocabulary'
import { AppError } from '../utils/errors'

declare let self: DedicatedWorkerGlobalScope

const parsers = {
  processDocx,
  processEpub,
  processFb2,
  processHtml,
  processMarkdown,
  processMobi,
  processPdf,
  processSubtitle,
  processTxt,
} satisfies Record<Exclude<BookWorker, 'processCbz'>, typeof processTxt>

function isBookParser(type: string): type is keyof typeof parsers {
  return Object.hasOwn(parsers, type)
}

self.onmessage = async (event: MessageEvent) => {
  const { id, type, payload } = event.data

  try {
    const execute = () => {
      if (isBookParser(type)) {
        const parse = () => parsers[type](payload.filePath, payload.filename, payload.userId)

        return observeBookWorker({ id: payload.importId, kind: 'book' }, parse)
      }

      switch (type) {
        case 'processCbz':
          return observeBookWorker({ id: payload.importId, kind: 'manga' }, () => processCbz(
            payload.filePath,
            payload.filename,
            payload.userId,
            (saved, total) => self.postMessage({ id, progress: { saved, total } }),
            payload.importId,
          ))
        case 'tokenizeHtmlPage':
          return tokenizeHtmlPage(payload.html, payload.language)
        case 'tokenizeOcrBlocks':
          return tokenizeOcrBlocks(payload.blocks, payload.language)
        case 'tokenizePlainText':
          return tokenizePlainText(payload.text, payload.language, payload.baseSentId)
        case 'extractBookDeckWords':
          return extractBookDeckWords(payload.bookId, payload.language)
        case 'extractReadingVocabulary':
          return extractReadingVocabulary(payload)
        case 'analyzeBookVocabulary':
          return analyzeBookVocabulary(payload.bookId, payload.language)
        case 'getBookSentenceCoverage':
          return getBookSentenceCoverage(payload)
        default:
          throw new Error(`Unknown task type: ${type}`)
      }
    }
    const result = await execute()

    self.postMessage({ id, success: true, data: result })
  }
  catch (error: unknown) {
    const err = error as Error
    self.postMessage({
      id,
      success: false,
      error: err?.message || String(error),
      stack: err?.stack,
      appError: error instanceof AppError
        ? { status: error.statusCode, code: error.code, details: error.details }
        : undefined,
    })
  }
}

self.postMessage({ ready: true })
