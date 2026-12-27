import type { AnalysisContext, SyncBook } from './book-sync-model'
import type { PagePayload } from '~/01.shared/types/models'
import { decodeMangaImage } from '~/01.shared/lib/manga-image'
import { i18n } from '~/01.shared/locales/i18n'
import { isTokenLimitError } from './book-sync-model'

/** Синхронизирует оглавление книги (ошибки не прерывают синк). */
export async function syncBookToc(ctx: AnalysisContext): Promise<void> {
  const { bookId, signal } = ctx

  try {
    const { repos } = ctx
    const toc = await repos.book.getToc(bookId, signal)
    signal.throwIfAborted()
    await repos.book.saveLocalToc(bookId, toc)
  }
  catch { }
}

/** Кэширует обложку книги локально, если её ещё нет. */
export async function cacheBookCover(book: SyncBook, cachePages: boolean, ctx: AnalysisContext): Promise<void> {
  const { signal } = ctx

  if (!cachePages || !book.coverUrl || book.localCoverUrl)
    return

  signal.throwIfAborted()
  const { repos } = ctx
  ctx.activity.phase = 'cover'
  ctx.progress.currentTask = i18n.global.t('bookInfo.syncTask.cachingCover')
  const cachedCover = await repos.book.getLocalCover(book.id)

  if (cachedCover || signal.aborted)
    return

  try {
    const blob = await repos.book.fetchImageBlob(book.coverUrl, { signal })

    if (signal.aborted)
      return

    await repos.book.saveLocalCover(book.id, blob)
    signal.throwIfAborted()
    ctx.onCover?.(book.id, blob)
  }
  catch (e) {
    if (signal.aborted)
      throw e

    console.warn('Failed to cache cover', e)
  }
}

function canCacheMangaPageImage(page: PagePayload | undefined, cachePages: boolean, signal: AbortSignal): page is PagePayload & { type: 'manga', imageUrl: string } {
  return cachePages && !signal.aborted && page?.type === 'manga' && Boolean(page.imageUrl)
}

async function cachePageAssets(
  ctx: AnalysisContext,
  page: PagePayload | undefined,
  pageNum: number,
  cachePages: boolean,
): Promise<void> {
  const { signal, bookId } = ctx

  if (!canCacheMangaPageImage(page, cachePages, signal))
    return

  const { repos } = ctx
  const cachedImage = await repos.book.getLocalImage(bookId, pageNum)

  if (cachedImage) {
    try {
      URL.revokeObjectURL(await decodeMangaImage(cachedImage, signal))

      return
    }
    catch {
      signal.throwIfAborted()
      await repos.book.discardImage(bookId, pageNum).catch(() => {})
    }
  }

  const blob = await repos.book.fetchImageBlob(page.imageUrl, { signal })
  URL.revokeObjectURL(await decodeMangaImage(blob, signal))
  signal.throwIfAborted()
  await repos.book.saveLocalImage(bookId, pageNum, blob)
}

export async function downloadPage(ctx: AnalysisContext, pageNum: number, cachePages: boolean) {
  try {
    const page = await ctx.repos.book.getPage(
      ctx.bookId,
      pageNum,
      true,
      { signal: ctx.signal, requireSavedPage: cachePages },
    )

    ctx.signal.throwIfAborted()

    if (!page)
      throw new Error('Missing page metadata')

    await cachePageAssets(
      ctx,
      page,
      pageNum,
      cachePages,
    )

    return page
  }
  catch (error) {
    ctx.signal.throwIfAborted()
    console.warn(`Failed to cache page ${pageNum}`, error)
    ctx.progress.missing.push(pageNum)

    return null
  }
}

export async function recognizePage(page: PagePayload, ctx: AnalysisContext) {
  try {
    const repo = ctx.repos.book
    const result = page.ocrVersion && page.ocrBlocks ? page : await repo.getMangaOcr(page, ctx.signal)

    ctx.signal.throwIfAborted()

    if (result.ocrBlocks?.length)
      await repo.getPageDict(ctx.bookId, page.pageNum, ctx.signal).catch(() => {})

    return result
  }
  catch (error) {
    ctx.signal.throwIfAborted()

    if (isTokenLimitError(error))
      throw error

    ctx.progress.unrecognized.push(page.pageNum)

    return null
  }
}
