import type { ImportCsvRequest } from '@injurka/insight-book-contracts'
import { ImportCsvRequestSchema } from '@injurka/insight-book-contracts'

export const fields = ['word', 'translation', 'transcription', 'tags'] as const
export type CsvField = typeof fields[number] | ''

function delimiterFor(text: string) {
  let quoted = false

  for (const char of text) {
    if (char === '"')
      quoted = !quoted

    if (!quoted && /[\r\n]/.test(char))
      break

    if (!quoted && char === '\t')
      return '\t'
  }

  return ','
}

function readQuoted(text: string, start: number) {
  let value = ''

  for (let i = start + 1; i < text.length; i++) {
    if (text[i] !== '"') {
      value += text[i]
    }
    else if (text[i + 1] === '"') {
      value += '"'
      i++
    }
    else {
      return { value, end: i }
    }
  }

  throw new Error('Unclosed quote')
}

function readCell(text: string, start: number, delimiter: string) {
  let value = ''
  let quoted = false
  let i = start

  while (i < text.length && ![delimiter, '\n', '\r'].includes(text[i])) {
    if (text[i] === '"' && !value.trim() && !quoted) {
      const field = readQuoted(text, i)
      value = field.value
      i = field.end
      quoted = true
    }
    else if (quoted && text[i].trim()) {
      throw new Error('Unexpected text after quote')
    }
    else {
      value += text[i]
    }

    i++
  }

  return { value: value.trim(), end: i }
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const delimiter = delimiterFor(text)
  const rows: string[][] = []
  let row: string[] = []
  let start = 0

  while (start <= text.length) {
    const { value, end } = readCell(text, start, delimiter)
    row.push(value)

    if (text[end] !== delimiter) {
      if (row.some(Boolean))
        rows.push(row)

      row = []
    }

    start = end + 1
  }

  if (!rows.length)
    throw new Error('Empty CSV')

  return rows
}

export function csvRequest(rows: string[][], columns: CsvField[], options: Omit<ImportCsvRequest, 'rows' | 'mapping'>) {
  const mapping = Object.fromEntries(columns.flatMap((field, index) => field ? [[field, String(index)]] : []))

  return ImportCsvRequestSchema.parse({
    ...options,
    mapping,
    rows: rows.map(row => Object.fromEntries(row.entries())),
  })
}
