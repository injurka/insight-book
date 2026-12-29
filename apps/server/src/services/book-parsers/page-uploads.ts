const CONCURRENCY = 8

/**
 * Checkpoints contain completed pages, which may have gaps. Old contiguous
 * checkpoints are a special case. Serialize snapshots so a slower save cannot
 * overwrite a newer one. Only metadata survives beyond each upload.
 */
export async function uploadPages<T extends { pageNum: number }>(
  total: number,
  resume: T[],
  upload: (pageNum: number) => Promise<T>,
  progress: (saved: number) => void,
  checkpoint: (pages: T[]) => Promise<void>,
): Promise<T[]> {
  const pages = new Map(resume.map(page => [page.pageNum, page]))
  const ordered = () => [...pages.values()].sort((a, b) => a.pageNum - b.pageNum)
  let next = 1
  let failure: { error: unknown } | undefined
  let pending = Promise.resolve()
  let persisted = pages.size

  async function save() {
    const snapshot = ordered()
    pending = pending.then(() => checkpoint(snapshot))
    persisted = snapshot.length
    await pending
  }

  async function worker() {
    try {
      while (next <= total) {
        if (failure)
          return

        const pageNum = next++

        if (pages.has(pageNum))
          continue

        pages.set(pageNum, await upload(pageNum))
        progress(pages.size)

        if (pages.size - persisted >= CONCURRENCY)
          await save()
      }
    }
    catch (error) {
      failure ??= { error }
    }
  }

  // Drain all in-flight PUTs before the caller can retry or delete assets.
  await Promise.all(Array.from({ length: Math.min(total, CONCURRENCY) }, worker))

  if (pages.size > persisted)
    await save()

  if (failure)
    throw failure.error

  return ordered()
}
