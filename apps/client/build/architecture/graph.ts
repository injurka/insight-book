import type { Dependency } from './imports.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { boundaryViolation, isRuntimeFile, localTarget } from './boundaries.ts'
import { dependenciesOf } from './imports.ts'

export function cyclesOf(graph: ReadonlyMap<string, readonly string[]>) {
  const complete = new Set<string>()
  const path: string[] = []
  const cycles: string[][] = []

  function visit(file: string) {
    if (complete.has(file))
      return

    const start = path.indexOf(file)

    if (start >= 0) {
      cycles.push([...path.slice(start), file])

      return
    }

    path.push(file)

    for (const target of graph.get(file) ?? [])
      visit(target)

    path.pop()
    complete.add(file)
  }

  for (const file of graph.keys())
    visit(file)

  return cycles
}

function sourcesAt(root: string, folder: string, files: Set<string>) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)

    if (entry.isDirectory() && !['node_modules', 'coverage', '__tests__', '__mocks__'].includes(entry.name))
      sourcesAt(root, path, files)
    else if (entry.isFile() && isRuntimeFile(entry.name))
      files.add(relative(root, path).replaceAll('\\', '/'))
  }
}

function workspaceFiles(root: string) {
  const files = new Set<string>()
  sourcesAt(root, root, files)
  const packages = resolve(root, '../../../packages')

  for (const entry of readdirSync(packages, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith('plugin-'))
      sourcesAt(root, join(packages, entry.name, 'src'), files)
  }

  return files
}

function findFile(files: Set<string>, target: string) {
  return [target, `${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.vue`, `${target}/index.ts`]
    .find(file => files.has(file))
}

function dependencyTarget(file: string, request: string) {
  if (request === '@injurka/insight-book-plugin-api/testing')
    return '../../../packages/plugin-api/src/testing/index.ts'

  const plugin = /^@injurka\/insight-book-(plugin-[\w-]+)$/.exec(request)

  return plugin ? `../../../packages/${plugin[1]}/src/index.ts` : localTarget(file, request)
}

function isPluginApi(request: string) {
  return request === '@injurka/insight-book-plugin-api'
    || request === '@injurka/insight-book-plugin-api/testing'
    || request.startsWith('@injurka/insight-book-plugin-api/styles/')
}

export function checkImport(file: string, dependency: Dependency) {
  const { request, typeOnly } = dependency

  if (!request)
    return 'Use literal module specifiers so dependency checks can resolve every import.'

  if (request.startsWith('@injurka/insight-book-plugin-') && !isPluginApi(request)) {
    if (file !== '03.domain/plugin/built-in-plugins.ts' || !/^@injurka\/insight-book-plugin-[\w-]+$/.test(request))
      return 'Load built-in plugins via the registry and share contracts via the plugin API.'
  }

  const target = localTarget(file, request)

  if (!target || /\.(?:css|scss|json|svg|png|webp|woff2?)$/.test(target))
    return

  return boundaryViolation(file, target, typeOnly)
}

export function auditWorkspace(root: string) {
  const files = workspaceFiles(root)
  const graph = new Map<string, string[]>()
  const violations: string[] = []

  for (const file of files) {
    const edges: string[] = []
    const text = readFileSync(join(root, file), 'utf8')

    for (const dependency of dependenciesOf(file, text)) {
      const message = checkImport(file, dependency)
      const request = dependency.request

      if (message)
        violations.push(`${file} → ${request ?? '<dynamic>'} — ${message}`)

      const target = request && dependencyTarget(file, request)

      if (!target || dependency.typeOnly)
        continue

      const resolved = findFile(files, target)

      if (resolved)
        edges.push(resolved)
      else if (!/\.(?:css|scss|json|svg|png|webp|woff2?)$/.test(target))
        violations.push(`${file} → ${target} — unresolved source`)
    }

    graph.set(file, edges)
  }

  return { graph, violations, cycles: cyclesOf(graph) }
}
