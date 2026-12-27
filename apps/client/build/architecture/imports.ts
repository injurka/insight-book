import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

export interface Dependency {
  request?: string
  offset: number
  typeOnly: boolean
}

function importTypesOnly(clause: ts.ImportClause | undefined) {
  const names = clause?.namedBindings

  if (clause?.isTypeOnly)
    return true

  return Boolean(!clause?.name && names && ts.isNamedImports(names) && names.elements.length && names.elements.every(element => element.isTypeOnly))
}

function exportTypesOnly(node: ts.ExportDeclaration) {
  const names = node.exportClause

  return Boolean(node.isTypeOnly || (names && ts.isNamedExports(names) && names.elements.length && names.elements.every(element => element.isTypeOnly)))
}

function isLoader(expression: ts.Expression) {
  return expression.kind === ts.SyntaxKind.ImportKeyword
    || (ts.isIdentifier(expression) && expression.text === 'require')
}

function scriptDependencies(name: string, text: string, start: number) {
  const ast = ts.createSourceFile(
    name,
    text,
    ts.ScriptTarget.Latest,
    false,
    name.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const dependencies: Dependency[] = []

  function add(node: ts.Node, typeOnly = false) {
    const request = ts.isStringLiteralLike(node) ? node.text : undefined
    dependencies.push({ request, offset: start + node.getStart(ast), typeOnly })
  }

  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node))
      add(node.moduleSpecifier, importTypesOnly(node.importClause))
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier)
      add(node.moduleSpecifier, exportTypesOnly(node))
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      add(node.argument.literal, true)
    else if (ts.isCallExpression(node) && node.arguments[0])
      inspectCall(node)

    ts.forEachChild(node, visit)
  }

  function inspectCall(node: ts.CallExpression) {
    if (isLoader(node.expression)) {
      add(node.arguments[0])
    }
    else if (node.expression.getText(ast) === 'import.meta.glob') {
      const pattern = node.arguments[0]

      if (!ts.isStringLiteralLike(pattern) || !pattern.text.endsWith('.json'))
        dependencies.push({ offset: start + pattern.getStart(ast), typeOnly: false })
    }
  }

  visit(ast)

  return dependencies
}

export function dependenciesOf(name: string, text: string) {
  if (!name.endsWith('.vue'))
    return scriptDependencies(name, text, 0)

  const { descriptor } = parse(text, { filename: name, sourceMap: false })

  return [descriptor.script, descriptor.scriptSetup].flatMap((block) => {
    if (!block)
      return []

    if (block.src)
      return [{ request: block.src, offset: block.loc.start.offset, typeOnly: false }]

    return scriptDependencies(name, block.content, block.loc.start.offset)
  })
}
