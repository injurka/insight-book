import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CJK_WEIGHTS } from '../../src/01.shared/lib/cjk-fonts.ts'

const publicDir = resolve(import.meta.dirname, '../../public')
const startupUnicodeRanges = /(?:^|,)U\+(?:20-7e|40e-44f)(?:,|;)/i

function criticalFontPathsForWeight(weight: string, startupOnly = false): string[] {
  const directory = `fonts/split/${weight}`
  const css = readFileSync(resolve(publicDir, directory, 'result-critical.css'), 'utf8')
  const faces = css.matchAll(/url\(["']?\.\/([^"')]+\.woff2(?:\?[^"')]+)?)["']?\)[^{}]*unicode-range:\s*([^}]+)/g)

  return Array.from(faces)
    .filter(([, , ranges]) => !startupOnly || startupUnicodeRanges.test(ranges))
    .map(([, file]) => `${directory}/${file}`)
}

export function criticalFontPaths(): string[] {
  return CJK_WEIGHTS.flatMap(weight => criticalFontPathsForWeight(weight))
}

export function fontPreloads(): Plugin {
  let base = '/'

  return {
    name: 'critical-font-preloads',
    apply: 'build',
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml: {
      order: 'post',
      handler() {
        // Preload the regular subsets containing basic Latin and Russian.
        return criticalFontPathsForWeight('regular', true).map(path => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            as: 'font',
            type: 'font/woff2',
            href: `${base}${path}`,
            crossorigin: '',
          },
          injectTo: 'head-prepend' as const,
        }))
      },
    },
  }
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
        attrs: { rel: 'stylesheet', href: `${base}fonts/split/${weight}/result-cjk.css` },
        injectTo: 'head',
      }))
    },
  }
}
