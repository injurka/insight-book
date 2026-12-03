import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CJK_WEIGHTS } from '../../src/01.shared/lib/cjk-fonts.ts'

const publicDir = resolve(import.meta.dirname, '../../public')
const preloadWeights = ['regular'] as const

function fontPathsForWeights(targetWeights: readonly string[]): string[] {
  return targetWeights.flatMap((weight) => {
    const directory = `fonts/split/${weight}`
    const css = readFileSync(resolve(publicDir, directory, 'result-critical.css'), 'utf8')

    return Array.from(css.matchAll(/url\(["']?\.\/([^"')]+\.woff2)["']?\)/g), match => `${directory}/${match[1]}`)
  })
}

export function criticalFontPaths(): string[] {
  return fontPathsForWeights(CJK_WEIGHTS)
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
        // Preload only primary regular critical subsets in <head> so startup
        // bandwidth is not saturated with 18 simultaneous font downloads.
        return fontPathsForWeights(preloadWeights).map(path => ({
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
