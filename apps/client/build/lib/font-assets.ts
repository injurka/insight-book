import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CJK_WEIGHTS } from '../../src/01.shared/lib/cjk-fonts.ts'

const publicDir = resolve(import.meta.dirname, '../../public')
const splitFontDir = 'fonts/split-v2'

export function criticalFontPaths(): string[] {
  return CJK_WEIGHTS.flatMap((weight) => {
    const directory = `${splitFontDir}/${weight}`
    const css = readFileSync(resolve(publicDir, directory, 'result-critical.css'), 'utf8')

    return Array.from(css.matchAll(/url\(["']?\.\/([^"')]+\.woff2)["']?\)/g), match => `${directory}/${match[1]}`)
  })
}

export function cjkFontStyles(): Plugin {
  let base = ''

  return {
    name: 'cjk-font-styles',
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml() {
      return CJK_WEIGHTS.map(weight => ({
        tag: 'link',
        attrs: { rel: 'stylesheet', href: `${base}${splitFontDir}/${weight}/result-cjk.css` },
        injectTo: 'head',
      }))
    },
  }
}
