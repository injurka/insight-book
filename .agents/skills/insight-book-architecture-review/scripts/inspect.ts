import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditWorkspace } from '../../../../apps/client/build/architecture/graph.ts'

const workspace = fileURLToPath(new URL('../../../../', import.meta.url))
const root = resolve(workspace, 'apps/client/src')
const usage = 'bun .agents/skills/insight-book-architecture-review/scripts/inspect.ts [path to client or plugin source]'

function print(line: string) {
  process.stdout.write(`${line}\n`)
}

function printEdges(title: string, lines: Set<string>) {
  print(`${title} (${lines.size})`)

  for (const line of [...lines].sort())
    print(`  ${line}`)
}

function printSelection(graph: ReadonlyMap<string, readonly string[]>, input: string) {
  const focus = resolve(input)
  const selected = new Set([...graph.keys()].filter((file) => {
    const path = resolve(root, file)

    return path === focus || path.startsWith(focus + sep)
  }))

  if (!selected.size || !(focus + sep).startsWith(workspace)) {
    console.error(`No runtime sources at ${input}. Use a path within the workspace.`)

    return false
  }

  const incoming = new Set<string>()
  const outgoing = new Set<string>()

  for (const [source, targets] of graph) {
    for (const target of targets) {
      if (selected.has(source) === selected.has(target))
        continue

      const lines = selected.has(source) ? outgoing : incoming
      lines.add(`${source} → ${target}`)
    }
  }

  print(`Selected files: ${selected.size}`)
  printEdges('Incoming', incoming)
  printEdges('Outgoing', outgoing)

  return true
}

function inspect(input?: string) {
  const { graph, cycles, violations } = auditWorkspace(root)
  const edgeCount = [...graph.values()].reduce((count, targets) => count + targets.length, 0)
  print(`Files: ${graph.size}, runtime imports: ${edgeCount}, cycles: ${cycles.length}, violations: ${violations.length}`)

  for (const cycle of cycles)
    console.error(`Cycle: ${cycle.join(' → ')}`)

  for (const violation of violations)
    console.error(violation)

  if (!graph.size) {
    console.error('Empty graph. Check the client source root.')

    return 2
  }

  if (input && !printSelection(graph, input))
    return 2

  return cycles.length || violations.length ? 1 : 0
}

const args = process.argv.slice(2)

if (args.length === 1 && args[0] === '--help') {
  print(usage)
}
else if (args.length > 1 || args[0]?.startsWith('-') || args[0] === '') {
  console.error(usage)
  process.exitCode = 2
}
else {
  process.exitCode = inspect(args[0])
}
