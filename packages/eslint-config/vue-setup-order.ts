import type { AST, ESLint, Rule, Scope, SourceCode } from 'eslint'

const categories = {
  import: ['import'],
  types: ['types'],
  defineProps: ['defineOptions', 'defineProps', 'defineEmits', 'defineSlots', 'defineExpose', 'defineModel', 'withDefaults'],
  composable: ['composable'],
  ref: ['ref', 'reactive', 'shallowRef', 'shallowReactive', 'toRef', 'toRefs', 'customRef', 'readonly', 'shallowReadonly'],
  computed: ['computed'],
  watch: ['watch', 'watchEffect', 'watchPostEffect', 'watchSyncEffect'],
  onMounted: [
    'onBeforeMount',
    'onMounted',
    'onBeforeUpdate',
    'onUpdated',
    'onBeforeUnmount',
    'onUnmounted',
    'onActivated',
    'onDeactivated',
    'onErrorCaptured',
    'onRenderTracked',
    'onRenderTriggered',
    'onServerPrefetch',
  ],
  function: ['function'],
  provide: ['provide'],
  unknown: ['unknown'],
}

const categoryByKeyword = new Map(Object.entries(categories).flatMap(([category, keywords]) => keywords.map(keyword => [keyword, category] as const)))

const typeDeclarations = new Set(['TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSEnumDeclaration'])
const composable = /^use[A-Z]/

type Statement = AST.Program['body'][number]
type Range = AST.Range

interface OrderedStatement {
  node: Statement
  order: number
  range: Range
}

interface Options {
  order?: string[]
  groupBlankLines?: boolean
}

interface VueParserServices {
  getDocumentFragment?: () => {
    children: Array<{
      type: string
      name?: string
      range: Range
      startTag?: { attributes: Array<{ directive: boolean, key: { name: string } }> }
    }>
  } | null
}

function getScriptSetupRange(sourceCode: SourceCode) {
  const services = sourceCode.parserServices as VueParserServices | undefined

  return services?.getDocumentFragment?.()?.children.find(child =>
    child.type === 'VElement'
    && child.name === 'script'
    && child.startTag?.attributes.some(attr => !attr.directive && attr.key.name === 'setup'))?.range
}

function classifyCall(node: Parameters<SourceCode['getText']>[0] | null, sourceCode: SourceCode) {
  if (node?.type !== 'CallExpression')
    return undefined

  if (node.callee.type === 'Identifier')
    return node.callee.name

  if (node.callee.type === 'MemberExpression')
    return sourceCode.getText(node.callee)

  return undefined
}

function classifyVariable(statement: Extract<Statement, { type: 'VariableDeclaration' }>, sourceCode: SourceCode, priorities: ReadonlyMap<string, number>) {
  const init = statement.declarations[0]?.init

  const callee = classifyCall(init, sourceCode)

  if (callee && composable.test(callee))
    return 'composable'

  if (callee && priorities.has(callee))
    return callee

  if (init?.type === 'ArrowFunctionExpression' || init?.type === 'FunctionExpression')
    return 'function'

  return 'ref'
}

function classify(statement: Statement, sourceCode: SourceCode, priorities: ReadonlyMap<string, number>): string {
  if (typeDeclarations.has(statement.type))
    return 'types'

  switch (statement.type) {
    case 'ImportDeclaration':
      return 'import'
    case 'ExportNamedDeclaration':
      return statement.declaration ? classify(statement.declaration, sourceCode, priorities) : 'unknown'
    case 'FunctionDeclaration':
      return 'function'
    case 'VariableDeclaration':
      return classifyVariable(statement, sourceCode, priorities)
    case 'ExpressionStatement':
      return classifyCall(statement.expression, sourceCode) ?? 'unknown'
    default:
      return 'unknown'
  }
}

function getStatementOrder(order: string[] = []) {
  const priorities = new Map(Object.keys(categories).map((category, index) => [category, index]))
  priorities.set('unknown', 99)
  order.forEach((keyword, index) => priorities.set(categoryByKeyword.get(keyword) ?? keyword, index))

  for (const [keyword, category] of categoryByKeyword)
    priorities.set(keyword, priorities.get(category)!)

  return (node: Statement, sourceCode: SourceCode) => priorities.get(classify(node, sourceCode, priorities)) ?? priorities.get('unknown')!
}

function getStatementRange(
  node: Statement,
  previousEnd: number | undefined,
  setupStart: number,
  sourceCode: SourceCode,
): Range {
  const [start, end] = node.range!
  const leading = sourceCode.getCommentsBefore(node).filter(comment => comment.range![0] >= (previousEnd ?? setupStart))
  const trailing = sourceCode.getCommentsAfter(node).filter(comment => comment.loc?.start.line === node.loc?.end.line)

  const detached = previousEnd === undefined
    ? leading.findLastIndex((comment, index) => {
        const next = leading[index + 1] ?? node

        return /^(?:eslint(?:-disable|-enable)?|global|exported)\b/.test(comment.value.trim())
          || next.loc!.start.line - comment.loc!.end.line > 1
      })
    : -1

  return [leading[detached + 1]?.range?.[0] ?? start, trailing.at(-1)?.range?.[1] ?? end]
}

function collectDependencies(statements: OrderedStatement[], sourceCode: SourceCode) {
  const byNode = new Map<object, OrderedStatement>(statements.map(statement => [statement.node, statement]))
  const dependencies = new Map(statements.map(statement => [statement, new Set<OrderedStatement>()]))
  const findStatement = (node: Scope.Definition['node'] | Scope.Reference['identifier']) => {
    const statement = byNode.get(node)
      ?? sourceCode.getAncestors(node as Statement).map(ancestor => byNode.get(ancestor)).find(Boolean)

    return statement?.node.type === 'FunctionDeclaration' ? undefined : statement
  }

  for (const scope of sourceCode.scopeManager.scopes) {
    for (const variable of scope.variables) {
      for (const definition of variable.defs) {
        const declaration = findStatement(definition.node)

        if (!declaration)
          continue

        for (const reference of variable.references) {
          const consumer = findStatement(reference.identifier)

          if (consumer && consumer !== declaration)
            dependencies.get(consumer)!.add(declaration)
        }
      }
    }
  }

  return dependencies
}

function sortByDependencies(statements: OrderedStatement[], sourceCode: SourceCode) {
  const dependencies = collectDependencies(statements, sourceCode)
  const pending = statements.toSorted((a, b) => a.order - b.order)
  const sorted: OrderedStatement[] = []
  const emitted = new Set<OrderedStatement>()

  while (pending.length) {
    const index = pending.findIndex(statement => [...dependencies.get(statement)!].every(dependency => emitted.has(dependency)))

    // Keep source order if the dependency graph contains a cycle.
    if (index === -1)
      return statements

    const [statement] = pending.splice(index, 1)
    sorted.push(statement)
    emitted.add(statement)
  }

  return sorted
}

function render(statements: OrderedStatement[], sourceCode: SourceCode, groupBlankLines: boolean) {
  const newline = sourceCode.text.includes('\r\n') ? '\r\n' : '\n'

  return statements.map(({ order, range }, index) => {
    const text = sourceCode.text.slice(...range)
    const previous = statements[index - 1]

    return previous && groupBlankLines && order !== previous.order ? newline + text : text
  }).join(newline)
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Enforce declaration order in Vue <script setup>' },
    fixable: 'code',
    schema: [{
      type: 'object',
      properties: {
        order: { type: 'array', items: { type: 'string' } },
        groupBlankLines: { type: 'boolean' },
      },
      additionalProperties: false,
    }],
    messages: { wrongOrder: 'Move this statement before the statement on line {{line}}.' },
  },
  create({ sourceCode, options, report }) {
    const { order, groupBlankLines = true } = (options[0] as Options | undefined) ?? {}
    const getOrder = getStatementOrder(order)

    return {
      Program(program) {
        const setup = getScriptSetupRange(sourceCode)

        if (!setup)
          return

        const nodes = program.body.filter(({ range }) => range && range[0] >= setup[0] && range[1] <= setup[1])
        const statements: OrderedStatement[] = []

        for (const node of nodes) {
          const previousEnd = statements.at(-1)?.range[1]
          statements.push({
            node,
            order: getOrder(node, sourceCode),
            range: getStatementRange(
              node,
              previousEnd,
              setup[0],
              sourceCode,
            ),
          })
        }

        const sorted = sortByDependencies(statements, sourceCode)
        const firstDifference = statements.findIndex((statement, index) => statement !== sorted[index])

        if (firstDifference === -1)
          return

        report({
          node: sorted[firstDifference].node,
          messageId: 'wrongOrder',
          data: { line: statements[firstDifference].node.loc!.start.line },
          fix: fixer => fixer.replaceTextRange([statements[0].range[0], statements.at(-1)!.range[1]], render(sorted, sourceCode, groupBlankLines)),
        })
      },
    }
  },
}

export const vueSetupOrderPlugin: ESLint.Plugin = {
  meta: { name: '@injurka/insight-book-vue-setup-order' },
  rules: { order: rule },
}
