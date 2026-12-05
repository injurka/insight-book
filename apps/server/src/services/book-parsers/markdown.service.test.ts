import { describe, expect, it } from 'bun:test'
import { parseMarkdownBuffer } from './markdown.service'

describe('markdown.service - parseMarkdownBuffer', () => {
  it('parses Markdown with YAML frontmatter, GFM tables, lists, code blocks, and multi-level TOC', () => {
    const mdContent = [
      '---',
      'title: "Архитектура систем"',
      'author: \'Алексей Смирнов\'',
      'lang: ru',
      '---',
      '',
      '# Введение в архитектуру',
      '',
      'Это основной текст первой главы с **жирным** и ~~зачеркнутым~~ текстом.',
      '',
      '## Сравнение подходов',
      '',
      '| Подход | Сложность |',
      '| --- | --- |',
      '| Монолит | Низкая |',
      '| Микросервисы | Высокая |',
      '',
      '### Примеры кода',
      '',
      '- Первый пункт',
      '- Второй пункт',
      '',
      '```ts',
      'const answer: number = 42',
      '```',
      '',
      '<script>alert("xss")</script>',
    ].join('\n')

    const bytes = new TextEncoder().encode(mdContent)
    const parsed = parseMarkdownBuffer(bytes, 'system-design.md')

    expect(parsed.title).toBe('Архитектура систем')
    expect(parsed.author).toBe('Алексей Смирнов')
    expect(parsed.language).toBe('ru')

    expect(parsed.toc).toHaveLength(3)
    expect(parsed.toc[0]).toMatchObject({
      id: 'sec-0',
      title: 'Введение в архитектуру',
      level: 1,
      order: 0,
    })
    expect(parsed.toc[1]).toMatchObject({
      id: 'sec-1',
      title: 'Сравнение подходов',
      level: 2,
      order: 1,
    })
    expect(parsed.toc[2]).toMatchObject({
      id: 'sec-2',
      title: 'Примеры кода',
      level: 3,
      order: 2,
    })

    const fullHtml = parsed.pages.join('')
    expect(fullHtml).toContain('<h1>Введение в архитектуру</h1>')
    expect(fullHtml).toContain('<table>')
    expect(fullHtml).toContain('<td>Микросервисы</td>')
    expect(fullHtml).toContain('<del>зачеркнутым</del>')
    expect(fullHtml).toContain('<ul>')
    expect(fullHtml).toContain('<pre><code')
    expect(fullHtml).not.toContain('<script>')
  })

  it('falls back to first H1 for title when frontmatter has no title, or filename when no H1 exists', () => {
    const mdWithH1 = new TextEncoder().encode('# Тайна третьей планеты\n\nТекст рассказа на русском языке.')
    const parsedWithH1 = parseMarkdownBuffer(mdWithH1, 'fallback-name.markdown')
    expect(parsedWithH1.title).toBe('Тайна третьей планеты')
    expect(parsedWithH1.author).toBeNull()
    expect(parsedWithH1.language).toBe('ru')

    const mdWithoutH1 = new TextEncoder().encode('Just a simple English paragraph without any headings at all.')
    const parsedWithoutH1 = parseMarkdownBuffer(mdWithoutH1, 'english-notes.markdown')
    expect(parsedWithoutH1.title).toBe('english-notes')
    expect(parsedWithoutH1.language).toBe('en')
    expect(parsedWithoutH1.toc).toHaveLength(0)
  })
})
