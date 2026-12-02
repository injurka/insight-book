import { expect, it } from 'bun:test'
import postcss from 'postcss'
import { hoverCapability } from './hover-capability'

const processor = postcss([hoverCapability])

it('guards hover selectors without changing focus, pressed state, or cascade order', () => {
  const { root } = processor.process('.button:hover, .button:focus-visible, .button:active { color: red } .button { color: blue }')
  const [states, media, base] = root.nodes

  expect(states.type === 'rule' && states.selectors).toEqual(['.button:focus-visible', '.button:active'])
  expect(media.type === 'atrule' && media.params).toBe('(hover: hover) and (pointer: fine)')
  expect(media.toString()).toContain('.button:hover')
  expect(base.type === 'rule' && base.selector).toBe('.button')
})

it('preserves an existing hover guard and ignores attribute literals and negation', () => {
  const css = '@media (hover: hover) and (pointer: fine) { .button:hover { color: red } } [data-state=":hover"], .button:not(:hover) { color: blue }'

  expect(processor.process(css).css).toBe(css)
})

it('guards hover inside Vue scoped escape selectors', () => {
  const { root } = processor.process('.actions :deep(.button:hover:not(:disabled)) { color: red }')

  expect(root.first?.type).toBe('atrule')
  expect(root.first?.toString()).toContain(':deep(.button:hover:not(:disabled))')
})

it('guards uppercase hover and preserves the enclosing media and layer', () => {
  const { root } = processor.process('@media (min-width: 40rem) { @layer ui { .button:HOVER { color: red } } }')

  expect(root.toString()).toMatch(/@media \(min-width: 40rem\) \{ @layer ui \{ @media \(hover: hover\) and \(pointer: fine\)\s*\{/)
})

it('only guards positive selector lists whose alternatives all require hover', () => {
  const guarded = ':is(.a:hover, .b:HOVER), :where(.a:hover), .card:has(> .button:hover)'
  const unguarded = ':is(.a:hover, .b), .card:has(.a:hover, .b), :not(:is(.a:hover, .b:hover)), :deep(.a:hover, .b)'
  const { root } = processor.process(`${guarded}, ${unguarded} { color: red }`)
  const [base, media] = root.nodes

  expect(base.type === 'rule' && base.selectors.join(', ')).toBe(unguarded)
  expect(media.type === 'atrule' && media.first?.type === 'rule' && media.first.selectors.join(', ')).toBe(guarded)
})

it('preserves equivalent hover guards and treats a media list as an alternative', () => {
  const css = '@media (pointer:fine) AND (hover:hover) { @layer ui { .a:hover { color: red } } }'
  expect(processor.process(css).css).toBe(css)

  const mediaList = '@media (hover: hover) and (pointer: fine), print { .a:hover { color: red } }'
  expect(processor.process(mediaList).css.match(/@media/g)).toHaveLength(2)
})

it('produces identical CSS when run again', () => {
  const first = processor.process('.button:hover, .button:active { color: red }').css

  expect(processor.process(first).css).toBe(first)
})
