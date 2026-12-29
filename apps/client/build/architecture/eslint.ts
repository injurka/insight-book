import type { Rule } from 'eslint'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isRuntimeFile } from './boundaries.ts'
import { auditWorkspace, checkImport } from './graph.ts'
import { dependenciesOf } from './imports.ts'

const root = fileURLToPath(new URL('../../src/', import.meta.url))

export const boundaries: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
  },
  create(context) {
    const file = relative(root, context.filename).replaceAll('\\', '/')

    if (!isRuntimeFile(file))
      return {}

    return {
      Program() {
        for (const dependency of dependenciesOf(file, context.sourceCode.text)) {
          const message = checkImport(file, dependency)

          if (message)
            context.report({ loc: context.sourceCode.getLocFromIndex(dependency.offset), message })
        }
      },
    }
  },
}

/** Check the whole graph once in a full lint run. The same audit runs in unit tests. */
export const graph: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const { cycles, violations } = auditWorkspace(root)

        for (const cycle of cycles)
          context.report({ node, message: `Runtime dependency cycle — ${cycle.join(' → ')}` })

        for (const message of violations) {
          if (message.includes('/packages/') || message.endsWith('unresolved source'))
            context.report({ node, message })
        }
      },
    }
  },
}
