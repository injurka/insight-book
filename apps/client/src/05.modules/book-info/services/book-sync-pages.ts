import type { AnalysisContext, SyncBook, SyncOptions } from './book-sync-model'
import { i18n } from '~/01.shared/locales/i18n'
import { cacheBookCover, downloadPage, recognizePage, syncBookToc } from './book-sync-assets'
import { processPageLearning } from './book-sync-learning'

async function processPage(
  book: SyncBook,
  pageNum: number,
  options: SyncOptions,
  ctx: AnalysisContext,
): Promise<void> {
  if (ctx.signal.aborted)
    throw new Error('Aborted')

  ctx.activity.phase = 'pages'
  ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.loadingContent', {
    page: pageNum,
    total: book.totalPages,
  })

  let page = await downloadPage(ctx, pageNum, options.cachePages)

  if (!page)
    return

  if (page.type === 'manga' && needsOcr(options)) {
    page = await recognizePage(page, ctx)

    if (!page)
      return
  }

  await processPageLearning(
    book,
    pageNum,
    page,
    options,
    ctx,
  )
  ctx.progress.pagesDone++
}

function needsOcr(options: SyncOptions) {
  return options.cacheOcr || options.analyzeSentences || options.analyzeWords || options.ttsSentences || options.ttsWords
}

async function processBookPages(book: SyncBook, options: SyncOptions, ctx: AnalysisContext): Promise<void> {
  const pages = ctx.retryPages ?? ctx.progress.selectedPages ?? Array.from({ length: book.totalPages }, (_, i) => i + 1)

  for (const [index, pageNum] of pages.entries()) {
    ctx.activity.currentPage = index + 1
    await processPage(
      book,
      pageNum,
      options,
      ctx,
    )
  }
}

export async function executeBookSync(book: SyncBook, options: SyncOptions, ctx: AnalysisContext) {
  await syncBookToc(ctx)
  ctx.signal.throwIfAborted()
  await cacheBookCover(book, options.cachePages, ctx)
  ctx.signal.throwIfAborted()

  const needPageContent = options.cachePages || needsOcr(options)

  if (needPageContent) {
    await processBookPages(book, options, ctx)
  }

  ctx.signal.throwIfAborted()
  const progress = ctx.progress

  if (book.type === 'manga' && needPageContent) {
    // Earlier pages can be evicted while the rest of the book is downloading.
    const audit = await ctx.repos.book.checkMangaCache(book.id, book.totalPages, {
      images: options.cachePages,
      ocr: needsOcr(options),
      pages: progress.selectedPages,
    })
    ctx.signal.throwIfAborted()
    progress.missing = [...new Set([...progress.missing, ...audit.missing])]
    progress.unrecognized = [...new Set([...progress.unrecognized, ...audit.unrecognized])].filter(num => !progress.missing.includes(num))
  }

  else if (options.cachePages) {
    const missing = await ctx.repos.book.missingBookPages(book.id, book.totalPages, progress.selectedPages)
    ctx.signal.throwIfAborted()
    progress.missing = [...new Set([...progress.missing, ...missing])]
  }
}
