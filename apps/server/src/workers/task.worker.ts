/// <reference lib="webworker" />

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
import {
  analyzeBookVocabulary,
  tokenizeHtmlPage,
  tokenizeOcrBlocks,
  tokenizePlainText,
} from '../services/nlp.service'
import { extractReadingVocabulary } from '../services/reading-vocabulary'
import { AppError } from '../utils/errors'

declare let self: DedicatedWorkerGlobalScope

self.onmessage = async (event: MessageEvent) => {
  const { id, type, payload } = event.data

  try {
    let result

    switch (type) {
      case 'processEpub':
        result = await processEpub(payload.filePath, payload.filename, payload.userId)
        break
      case 'processFb2':
        result = await processFb2(payload.filePath, payload.filename, payload.userId)
        break
      case 'processDocx':
        result = await processDocx(payload.filePath, payload.filename, payload.userId)
        break
      case 'processTxt':
        result = await processTxt(payload.filePath, payload.filename, payload.userId)
        break
      case 'processMarkdown':
        result = await processMarkdown(payload.filePath, payload.filename, payload.userId)
        break
      case 'processSubtitle':
        result = await processSubtitle(payload.filePath, payload.filename, payload.userId)
        break
      case 'processHtml':
        result = await processHtml(payload.filePath, payload.filename, payload.userId)
        break
      case 'processPdf':
        result = await processPdf(payload.filePath, payload.filename, payload.userId)
        break
      case 'processMobi':
        result = await processMobi(payload.filePath, payload.filename, payload.userId)
        break
      case 'processCbz':
        result = await processCbz(
          payload.filePath,
          payload.filename,
          payload.userId,
          (saved, total) => self.postMessage({ id, progress: { saved, total } }),
          payload.importId,
        )
        break
      case 'tokenizeHtmlPage':
        result = await tokenizeHtmlPage(payload.html, payload.language)
        break
      case 'tokenizeOcrBlocks':
        result = await tokenizeOcrBlocks(payload.blocks, payload.language)
        break
      case 'tokenizePlainText':
        result = await tokenizePlainText(payload.text, payload.language, payload.baseSentId)
        break
      case 'extractBookDeckWords':
        result = await extractBookDeckWords(payload.bookId, payload.language)
        break
      case 'extractReadingVocabulary':
        result = await extractReadingVocabulary(payload)
        break
      case 'analyzeBookVocabulary':
        result = await analyzeBookVocabulary(payload.bookId, payload.language)
        break
      case 'getBookSentenceCoverage':
        result = await getBookSentenceCoverage(payload)
        break
      default:
        throw new Error(`Unknown task type: ${type}`)
    }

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
