import type { Plugin, Rule } from 'postcss'
import type { Selector } from 'postcss-selector-parser'
import selectorParser from 'postcss-selector-parser'

const hoverQuery = '(hover: hover) and (pointer: fine)'

const equivalentHoverQueries = new Set([
  '(hover:hover)and(pointer:fine)',
  '(pointer:fine)and(hover:hover)',
])

function isGuarded(rule: Rule): boolean {
  for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
    if (
      parent.type === 'atrule'
      && parent.name.toLowerCase() === 'media'
      && equivalentHoverQueries.has(parent.params.replace(/\s+/g, '').toLowerCase())
    ) {
      return true
    }
  }

  return false
}

// Each branch must require hover. In particular, :not() inverts the condition.
const selectorListPseudos = new Set([
  ':is',
  ':where',
  ':has',
  ':deep',
  ':global',
  ':slotted',
  '::v-deep',
  '::v-global',
  '::v-slotted',
])

function requiresHover(selector: Selector): boolean {
  return selector.nodes.some((node) => {
    if (node.type !== 'pseudo')
      return false

    const name = node.value.toLowerCase()

    return name === ':hover' || (selectorListPseudos.has(name) && node.nodes.length > 0 && node.nodes.every(requiresHover))
  })
}

/** Apply the same hover policy to plain CSS and compiled Sass. */
export const hoverCapability: Plugin = {
  postcssPlugin: 'insight-hover-capability',
  Once(root, { AtRule }) {
    root.walkRules(/:hover\b/i, (rule) => {
      if (isGuarded(rule))
        return

      const hover: string[] = []
      const other: string[] = []

      for (const selector of selectorParser().astSync(rule.selector).nodes) {
        const group = requiresHover(selector) ? hover : other
        group.push(selector.toString())
      }

      if (!hover.length)
        return

      const media = new AtRule({ name: 'media', params: hoverQuery, source: rule.source })
      media.append(rule.clone({ selectors: hover }))
      rule.after(media)

      if (other.length)
        rule.selectors = other
      else
        rule.remove()
    })
  },
}

export const hoverCapabilityPostcss = { plugins: [hoverCapability] }
