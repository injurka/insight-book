import { posix } from 'node:path'

const layers = [
  '01.shared',
  '00.infrastructure',
  '02.kit',
  '03.domain',
  '04.features',
  '05.modules',
  '06.layouts',
  '07.views',
  '08.app',
]

const domainDependencies: Record<string, string[]> = {
  activity: ['network', 'session', 'settings'],
  analysis: ['network', 'reading', 'settings'],
  book: ['session'],
  dictionary: ['session', 'settings'],
  learning: ['book'],
  notifications: ['session', 'settings'],
  reading: ['book'],
}

const pluginSources = /^\.\.\/\.\.\/\.\.\/packages\/(plugin-[^/]+)\/src\//
const kitEntry = /^02\.kit(?:\/(?:atoms|molecules|organisms)\/[^/]+\/ui)?$/
const sourceExtension = /\.(?:[cm]?[jt]sx?|vue)$/
const reserved = new Set(['model', 'ui', 'lib', 'store', 'features', 'composables', 'services', 'schemas'])

export function isRuntimeFile(name: string) {
  return sourceExtension.test(name) && !/(?:^|\/)(?:__tests__|__mocks__|node_modules|coverage)\/|\.(?:test|spec|stories|d)\.[^/]+$/.test(name)
}

export function localTarget(from: string, specifier: string) {
  const request = specifier.split(/[?#]/)[0].replaceAll('\\', '/')

  const plugin = pluginSources.exec(from)

  if (plugin && request.startsWith('@/'))
    return posix.join(plugin[0], request.slice(2))

  if (request.startsWith('.'))
    return posix.join(posix.dirname(from), request).replace(/^\.\.\/\.\.\/\.\.\/apps\/client\/src\//, '')

  if (/^(?:~|@|\/?src)\//.test(request))
    return posix.normalize(request.replace(/^(?:~|@|\/?src)\//, ''))

  if (request.startsWith('/'))
    return posix.normalize(request.slice(1))
}

function location(file: string) {
  const path = file.replace(/\.[cm]?[jt]sx?$/, '').replace(/\/index$/, '')
  const [folder, slice, entry, ...inner] = path.split('/')
  const layer = ['app.vue', 'main', 'load-cjk-fonts'].includes(folder) ? '08.app' : folder

  return {
    path,
    layer,
    slice,
    entry,
    deep: inner.length > 0,
  }
}

type Location = ReturnType<typeof location>

function validatePlugin(source: string, target: string) {
  const plugin = pluginSources.exec(source)?.[1]

  if (!plugin || pluginSources.exec(`${target}/`)?.[1] === plugin)
    return

  if (kitEntry.test(target) || ['01.shared/lib/markdown', '01.shared/composables/use-inline-canvas-lock'].includes(target))
    return

  return 'Use the plugin context or the public UI kit instead of host internals.'
}

function validateInfrastructure(from: Location, to: Location) {
  if (['08.app', '00.infrastructure'].includes(from.layer))
    return

  if (from.layer === '02.kit')
    return 'Pass state and callbacks to UI kit components.'

  if (['platform', 'telemetry'].includes(to.slice))
    return

  if (from.layer === '03.domain') {
    if (from.entry === 'api')
      return

    if (from.slice === 'session' && to.path === '00.infrastructure/http/auth-session.service')
      return

    if (from.slice === 'network' && to.path === '00.infrastructure/outbox/outbox.service')
      return
  }

  return 'Use a domain repository for HTTP, database and queue access.'
}

function validateAdapter(from: Location, to: Location, typeOnly: boolean) {
  if (from.layer !== '03.domain' || to.layer !== '03.domain')
    return

  if (from.entry === 'model' && to.entry === 'api')
    return 'Access data through injected repository contracts.'

  if (from.entry !== 'api')
    return

  if (from.slice === to.slice && ['api', 'lib', 'schemas'].includes(to.entry))
    return

  if (!typeOnly || to.entry !== 'contract')
    return 'Use domain contracts to keep data adapters independent of stores and services.'
}

function validateDomain(from: Location, to: Location, typeOnly: boolean) {
  if (from.layer !== '03.domain' || to.layer !== '03.domain')
    return

  if (from.slice === 'repositories') {
    if (!typeOnly || to.entry !== 'contract')
      return 'Repository injection may import only domain contracts as types.'

    return
  }

  if (to.slice === 'repositories' || from.slice === to.slice)
    return

  if (!domainDependencies[from.slice]?.includes(to.slice))
    return 'Compose independent domains in a feature or module.'
}

const kitLevels = ['atoms', 'molecules', 'organisms']

function validateKitEntry(from: Location, to: Location) {
  if (from.layer === to.layer && from.slice === to.slice && from.entry === to.entry)
    return

  if (from.layer === '02.kit' && kitLevels.includes(from.slice) && kitLevels.indexOf(from.slice) < kitLevels.indexOf(to.slice))
    return 'A UI kit component cannot depend on a more complex level.'

  if (!kitEntry.test(to.path))
    return 'Use ~/02.kit or a component’s ui/index.ts entry.'
}

function isPrivateEntry(to: Location) {
  return to.deep || reserved.has(to.entry) || (to.entry && !/^[a-z][a-z0-9-]*$/.test(to.entry))
}

function validatePublicEntry(from: Location, to: Location) {
  if (to.layer === '02.kit')
    return validateKitEntry(from, to)

  if (!['03.domain', '04.features', '05.modules', '06.layouts'].includes(to.layer))
    return

  if (from.layer === to.layer && from.slice === to.slice)
    return

  if (isPrivateEntry(to))
    return 'Import the slice root or a named public entry, including for lazy components.'

  if (to.path === '03.domain/plugin/storage' && from.layer !== '08.app')
    return 'Access plugin manifests through the plugin repository.'

  if (to.entry === 'api' && !from.path.startsWith('08.app/providers/'))
    return 'Only application providers may construct repository implementations.'
}

function validateShared(from: Location, to: Location) {
  if (from.layer === '00.infrastructure' && !['types', 'lib', 'constants', 'locales'].includes(to.slice))
    return 'Infrastructure may use shared types, utilities, constants and locales only.'

  if (from.layer === '02.kit' && ['events', 'notifications'].includes(to.slice))
    return 'Pass state and callbacks to UI kit components.'
}

function validateDirection(from: Location, to: Location) {
  if (layers.indexOf(to.layer) > layers.indexOf(from.layer))
    return 'A lower layer cannot import a higher layer.'

  if (from.layer === to.layer && from.slice !== to.slice && ['04.features', '05.modules', '06.layouts', '07.views'].includes(to.layer))
    return 'Compose sibling slices in a higher layer.'

  if (to.layer === '01.shared')
    return validateShared(from, to)

  if (to.layer === '00.infrastructure')
    return validateInfrastructure(from, to)
}

function validateContract(from: Location, to: Location, typeOnly: boolean) {
  if (from.layer === '03.domain' && from.entry === 'contract' && (!typeOnly || to.layer !== '01.shared'))
    return 'Contracts must be independent of stores, UI and concrete adapters.'
}

export function boundaryViolation(source: string, target: string, typeOnly = false): string | undefined {
  const from = location(source)
  const to = location(target)

  if (pluginSources.test(source))
    return validatePlugin(source, to.path)

  if (!layers.includes(to.layer))
    return 'Import a known client layer or a workspace package through its package name.'

  return validateContract(from, to, typeOnly)
    ?? validateDirection(from, to)
    ?? validateAdapter(from, to, typeOnly)
    ?? validateDomain(from, to, typeOnly)
    ?? validatePublicEntry(from, to)
}
