import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, normalize } from 'node:path'

interface Task {
  taskId: string
  directory: string
  task: string
  inputs: Record<string, string>
  dependencies: string[]
}

const dry = Bun.spawnSync(['bun', 'run', 'turbo', 'run', 'build', 'typecheck', 'lint', 'test', '--dry=json'])
assert.equal(dry.exitCode, 0, dry.stderr.toString())
const { tasks }: { tasks: Task[] } = JSON.parse(dry.stdout.toString())
const byId = new Map(tasks.map(task => [task.taskId, task]))

function includes(task: Task, file: string, visited = new Set<string>()): boolean {
  if (visited.has(task.taskId))
    return false

  visited.add(task.taskId)
  if (Object.keys(task.inputs).some(path => normalize(join(task.directory, path)) === file))
    return true

  return task.dependencies.some((id) => {
    const dependency = byId.get(id)
    return dependency && includes(dependency, file, visited)
  })
}

function check(directory: string, name: string, file: string) {
  const task = tasks.find(candidate => candidate.directory === directory && candidate.task === name)
  assert(task, `Missing ${name} task in ${directory}`)
  assert(includes(task, file), `${task.taskId} cache ignores ${file}`)
}

for (const app of ['apps/client', 'apps/admin', 'apps/server'])
  check(app, 'typecheck', 'packages/contracts/src/book.ts')

for (const name of ['lint', 'test'])
  check('apps/client', name, 'packages/plugin-today/src/index.ts')

const aliases = new Bun.Glob('packages/plugin-*/vite.config.ts')
let checked = 0
for (const config of aliases.scanSync('.')) {
  if (!readFileSync(config, 'utf8').includes('apps/client/src'))
    continue

  const directory = config.slice(0, -'/vite.config.ts'.length)
  check(directory, 'build', 'apps/client/src/02.kit/atoms/kit-btn/ui/index.ts')
  check(directory, 'build', 'apps/client/src/assets/scss/_setup.scss')
  checked++
}
assert(checked > 0, 'No plugin imports from the client were checked')
console.log(`Turbo inputs verified for the apps and ${checked} plugin builds`)
