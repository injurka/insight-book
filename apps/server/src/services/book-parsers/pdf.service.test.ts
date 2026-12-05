import { describe, expect, it } from 'bun:test'
import { createMinimalPdfBuffer } from '../../tests/fixtures/book-binary-fixtures'
import { parsePdfBuffer } from './pdf.service'

describe('pdf.service', () => {
  it('parses PDF buffer, extracts metadata and headings, joins wrapped/hyphenated lines, and strips page numbers', async () => {
    const streamCommands = [
      'BT',
      '/F1 18 Tf',
      '1 0 0 1 72 720 Tm',
      '(Chapter 1) Tj',
      '/F1 12 Tf',
      '1 0 0 1 72 680 Tm',
      '(This is an inter-) Tj',
      '1 0 0 1 72 664 Tm',
      '(national book that continues) Tj',
      '1 0 0 1 72 648 Tm',
      '(across multiple lines.) Tj',
      '1 0 0 1 72 610 Tm',
      '(Second paragraph starts here.) Tj',
      '1 0 0 1 300 30 Tm',
      '(1) Tj',
      'ET',
    ].join('\n')

    const pdfBytes = createMinimalPdfBuffer({
      title: 'Deep Space Odyssey',
      author: 'Arthur Clarke',
      streamCommands,
    })

    const parsed = await parsePdfBuffer(pdfBytes, 'fallback-name.pdf')

    expect(parsed.title).toBe('Deep Space Odyssey')
    expect(parsed.author).toBe('Arthur Clarke')
    expect(parsed.language).toBe('en')
    expect(parsed.toc).toHaveLength(1)
    expect(parsed.toc[0]).toMatchObject({
      title: 'Chapter 1',
      pageNum: 1,
    })
    expect(parsed.pages).toHaveLength(1)
    expect(parsed.pages[0]).toContain('<h2>Chapter 1</h2>')
    expect(parsed.pages[0]).toContain('<p>This is an international book that continues across multiple lines.</p>')
    expect(parsed.pages[0]).toContain('<p>Second paragraph starts here.</p>')
    expect(parsed.pages[0]).not.toContain('<p>1</p>')
  })

  it('cleans generic Microsoft Word titles and ignored authors in PDF metadata', async () => {
    const streamCommands = [
      'BT',
      '/F1 12 Tf',
      '1 0 0 1 72 700 Tm',
      '(Hello PDF reader.) Tj',
      'ET',
    ].join('\n')

    const pdfBytes = createMinimalPdfBuffer({
      title: 'Microsoft Word - untitled.docx',
      author: 'Windows User',
      streamCommands,
    })

    const parsed = await parsePdfBuffer(pdfBytes, 'clean-fallback-title.pdf')

    expect(parsed.title).toBe('clean-fallback-title')
    expect(parsed.author).toBeNull()
    expect(parsed.pages[0]).toContain('<p>Hello PDF reader.</p>')
  })
})
