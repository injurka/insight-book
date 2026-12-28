import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const documents = new Set(['AGENTS.md', 'apps/client/AGENTS.md', 'apps/client/readme.md', 'apps/client/src/readme.md'])
const missing = new Set<string>()
let links = 0

// Follow the same relative links an agent would use, including those in tables.
for (const document of documents) {
  const file = resolve(root, document)

  if (!existsSync(file)) {
    missing.add(document)
    continue
  }

  Bun.markdown.render(readFileSync(file, 'utf8'), {
    link(text, { href }) {
      if (/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(href))
        return text

      const path = decodeURIComponent(href.split(/[?#]/)[0])
      const target = path.startsWith('/') ? resolve(root, `.${path}`) : resolve(dirname(file), path)
      const name = relative(root, target).replaceAll('\\', '/')
      links++

      if (name.startsWith('../') || !existsSync(target))
        missing.add(`${document} → ${href}`)
      else if (name.startsWith('.agents/skills/') && name.endsWith('.md'))
        documents.add(name)

      return text
    },
  })
}

for (const link of missing)
  console.error(`Broken local reference: ${link}`)

process.stdout.write(`Documents: ${documents.size}, local links: ${links}, broken: ${missing.size}\n`)
process.exitCode = missing.size ? 1 : 0
