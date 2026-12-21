export function splitCbz<T>(chapters: T[], title: (part: T[]) => string) {
  const batches = []
  const size = 10
  for (let offset = 0; offset < chapters.length; offset += size) {
    const part = chapters.slice(offset, offset + size)
    batches.push({ title: title(part), chapters: part })
  }
  return batches
}
