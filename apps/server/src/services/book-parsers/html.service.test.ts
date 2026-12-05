import { describe, expect, it } from 'bun:test'
import { parseHtmlBuffer } from './html.service'

describe('html.service — parseHtmlBuffer', () => {
  it('decodes Windows-1251 via <meta charset="windows-1251"> and extracts Russian content cleanly', () => {
    // Encode Windows-1251 bytes manually for:
    // <html><head><meta charset="windows-1251"><title>Русская классика</title></head><body><h1>Глава первая</h1><p>Мой дядя самых честных правил.</p></body></html>
    const unicodeToCp1251 = (str: string): Uint8Array => {
      const out: number[] = []

      for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i)

        if (code < 0x80) {
          out.push(code)
        }
        else if (code >= 0x0410 && code <= 0x044F) {
          out.push(code - 0x0410 + 0xC0)
        }
        else if (code === 0x0401) {
          out.push(0xA8)
        }
        else if (code === 0x0451) {
          out.push(0xB8)
        }
        else {
          out.push(0x3F)
        }
      }

      return new Uint8Array(out)
    }

    const rawHtml = '<html><head><meta charset="windows-1251"><title>Русская классика</title></head><body><h1>Глава первая</h1><p>Мой дядя самых честных правил, когда не в шутку занемог.</p></body></html>'
    const cp1251Bytes = unicodeToCp1251(rawHtml)

    const parsed = parseHtmlBuffer(cp1251Bytes, 'onegin.html')

    expect(parsed.title).toBe('Русская классика')
    expect(parsed.language).toBe('ru')
    expect(parsed.toc).toHaveLength(1)
    expect(parsed.toc[0].title).toBe('Глава первая')
    expect(parsed.toc[0].level).toBe(1)
    expect(parsed.pages[0]).toContain('<h1>Глава первая</h1>')
    expect(parsed.pages[0]).toContain('<p>Мой дядя самых честных правил, когда не в шутку занемог.</p>')
  })

  it('extracts metadata, removes <script>/<nav>/<aside>, builds TOC from headings, and strips dangerous attributes', () => {
    const htmlContent = `
      <!DOCTYPE html>
      <html lang="en">
        <head>
          <title>Fallback Title</title>
          <meta property="og:title" content="Clean Architecture Guide" />
          <meta name="author" content="Robert Martin" />
          <style>body { color: red; }</style>
          <script>alert("xss")</script>
        </head>
        <body>
          <nav><a href="/home">Home Navigation</a></nav>
          <aside>Sidebar advertisement</aside>
          <main>
            <h1 class="hero" onclick="evil()">Chapter 1: Introduction</h1>
            <p style="color:blue" onmouseover="hack()">Software architecture is the art of drawing lines that <strong class="bold">matter</strong>.</p>
            <div class="wrapper">
              Direct text inside a div container.
              <h2>Section 1.1: Boundaries</h2>
              <ul>
                <li onclick="bad()">First principle</li>
                <li>Second principle</li>
              </ul>
            </div>
            <img src="javascript:alert(1)" onerror="steal()" />
            <img src="https://example.com/diagram.png" alt="Architecture Diagram" onerror="steal()" />
          </main>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `

    const bytes = new TextEncoder().encode(htmlContent)
    const parsed = parseHtmlBuffer(bytes, 'arch.html')

    expect(parsed.title).toBe('Clean Architecture Guide')
    expect(parsed.author).toBe('Robert Martin')
    expect(parsed.language).toBe('en')

    expect(parsed.toc).toHaveLength(2)
    expect(parsed.toc[0]).toMatchObject({
      title: 'Chapter 1: Introduction',
      level: 1,
      pageNum: 1,
    })
    expect(parsed.toc[1]).toMatchObject({
      title: 'Section 1.1: Boundaries',
      level: 2,
      pageNum: 1,
    })

    const combinedHtml = parsed.pages.join('\n')
    expect(combinedHtml).toContain('<h1>Chapter 1: Introduction</h1>')
    expect(combinedHtml).toContain('<p>Software architecture is the art of drawing lines that <strong>matter</strong>.</p>')
    expect(combinedHtml).toContain('<p>Direct text inside a div container.</p>')
    expect(combinedHtml).toContain('<h2>Section 1.1: Boundaries</h2>')
    expect(combinedHtml).toContain('<ul><li>First principle</li><li>Second principle</li></ul>')
    expect(combinedHtml).toContain('<img src="https://example.com/diagram.png" alt="Architecture Diagram" />')

    // Ensure noise and dangerous attributes are completely stripped
    expect(combinedHtml).not.toContain('Home Navigation')
    expect(combinedHtml).not.toContain('Sidebar advertisement')
    expect(combinedHtml).not.toContain('Copyright 2026')
    expect(combinedHtml).not.toContain('alert("xss")')
    expect(combinedHtml).not.toContain('onclick')
    expect(combinedHtml).not.toContain('onmouseover')
    expect(combinedHtml).not.toContain('onerror')
    expect(combinedHtml).not.toContain('javascript:alert')
    expect(combinedHtml).not.toContain('style=')
    expect(combinedHtml).not.toContain('class=')
  })
})
