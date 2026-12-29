/**
 * Simplified 话 in chapter labels distinguishes these translated editions
 * from Japanese 第…話. A Han-only title on its own is ambiguous.
 */
export function hasChineseChapters(chapters: string[]) {
  return chapters.some(title => /^第\s*[0-9一二三四五六七八九十百]+\s*话/u.test(title.normalize('NFKC').trim()))
}
