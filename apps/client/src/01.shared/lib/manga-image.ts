/**
 * A successful HTTP response is not enough. Keep the URL alive until the
 * caller either commits the decoded page or discards the superseded request.
 */
export async function decodeMangaImage(blob: Blob, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const url = URL.createObjectURL(blob)

  try {
    const image = new Image()
    image.src = url
    await image.decode()
    signal.throwIfAborted()

    if (!image.naturalWidth || !image.naturalHeight)
      throw new Error('Empty manga image')

    return url
  }
  catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}
