// @vitest-environment node
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { auditWorkspace, checkImport, cyclesOf } from '../../build/architecture/graph'
import { dependenciesOf } from '../../build/architecture/imports'

describe('client architecture', () => {
  it.each([
    ['02.kit/atoms/a/ui/button.ts', 'import \'~/02.kit/organisms/kit-prompt/ui\''],
    ['03.domain/dictionary/api/decks.ts', 'import \'~/03.domain/settings\''],
    ['03.domain/book/model/book.ts', 'import \'../api/book.repository\''],
    ['../../../packages/plugin-one/src/index.ts', 'import(\'@injurka/insight-book-plugin-today\')'],
    ['07.views/book.ts', 'import \'@injurka/insight-book-plugin-today/src/ui\''],
    ['00.infrastructure/database/db.ts', 'import \'~/01.shared/composables/use-toast\''],
    ['05.modules/settings/ui/list.ts', 'import \'~/03.domain/plugin/storage\''],
    ['01.shared/lib/file.ts', 'import \'~/08.app/router/router\''],
    ['00.infrastructure/http/client.ts', 'export * from \'../../03.domain/session\''],
    ['02.kit/atoms/kit-test/ui/index.ts', 'import \'~/00.infrastructure/telemetry/use-tracking\''],
    ['03.domain/session/model/test.ts', 'import { router } from \'~/08.app/router/router\''],
    ['03.domain/analysis/model/logic.ts', 'export { api } from \'~/00.infrastructure/http/api.service\''],
    ['03.domain/analysis/contract.ts', 'import type { Foo } from \'./api/implementation\''],
    ['03.domain/repositories.ts', 'import { api } from \'./book/api\''],
    ['03.domain/book/model/logic.ts', 'import type { Foo } from \'../../dictionary\''],
    ['04.features/search/index.ts', 'import(\'../reader\')'],
    ['05.modules/reader/ui/page.ts', 'import(\'../../library\')'],
    ['05.modules/reader/index.ts', 'import(\'~/03.domain/book/api\')'],
    ['05.modules/library/ui/page.ts', 'import(\'../../../03.domain/book/model/book.store\')'],
    ['07.views/book.ts', 'export * from \'../05.modules/library/store/../ui/library-view.vue\''],
    ['07.views/book.ts', 'const page = () => import(`~/05.modules/reader/ui/page.vue`)'],
    ['07.views/book.ts', 'const page = () => import(dynamicName)'],
    ['07.views/book.ts', 'const views = import.meta.glob(\'../05.modules/**/ui/*.vue\')'],
    ['07.views/book.ts', 'const item = require(\'~/02.kit/atoms/kit-btn/ui/kit-btn.vue\')'],
    ['07.views/book.ts', 'type Book = import(\'~/03.domain/book/lib/book.entity\').BookEntity'],
    ['../../../packages/plugin-one/src/index.ts', 'import { useBookStore } from \'~/03.domain/book\''],
  ])('rejects %s importing %s', (file, text) => {
    const [dependency] = dependenciesOf(file, text)
    expect(checkImport(file, dependency)).toBeTruthy()
  })

  it.each([
    ['02.kit/organisms/a/ui/modal.ts', 'import \'~/02.kit/atoms/kit-btn/ui\''],
    ['03.domain/dictionary/api/decks.ts', 'import type { Foo } from \'../contract\''],
    ['03.domain/book/model/book.ts', 'import { useRepos } from \'../../repositories\''],
    ['../../../packages/plugin-one/src/dev-main.ts', 'import \'@injurka/insight-book-plugin-api/testing\''],
    ['03.domain/plugin/built-in-plugins.ts', 'import(\'@injurka/insight-book-plugin-today\')'],
    ['00.infrastructure/database/db.ts', 'import type { Book } from \'~/01.shared/types/models\''],
    ['03.domain/repositories.ts', 'import { type IBookRepository } from \'./book/contract\''],
    ['03.domain/reading/model/reading.ts', 'import { useBookStore } from \'../../book\''],
    ['05.modules/library/ui/shelf.ts', 'import \'../store/library.store\''],
    ['07.views/reader.ts', 'import(\'~/05.modules/reader/views\')'],
    ['07.views/reader.ts', 'import { KitBtn } from \'~/02.kit/atoms/kit-btn/ui\''],
    ['08.app/providers/repos.ts', 'import { createBookRepository } from \'~/03.domain/book/api\''],
    ['../../../packages/plugin-one/src/index.ts', 'import { KitBtn } from \'~/02.kit\''],
    ['../../../packages/plugin-one/src/index.ts', 'import \'@/ui/app.vue\''],
  ])('allows %s importing %s', (file, text) => {
    const [dependency] = dependenciesOf(file, text)
    expect(checkImport(file, dependency)).toBeUndefined()
  })

  it('checks both Vue scripts, ignores strings and distinguishes erased imports', () => {
    const text = `<script lang="ts">export type { X } from './x'</script>
      <script setup lang="ts">
        import { type A, B } from './b'
        const ignored = "import('./fake')"
        const lazy = () => import('./c.vue')
      </script>`
    const deps = dependenciesOf('example.vue', text)

    expect(deps.map(dep => [dep.request, dep.typeOnly])).toEqual([['./x', true], ['./b', false], ['./c.vue', false]])
    expect(text.slice(deps[2].offset)).toMatch(/^'.\/c.vue'/)
  })

  it('reports a concrete runtime cycle and a self import without counting shared leaves', () => {
    const graph = new Map([
      ['root', ['a', 'leaf', 'self']],
      ['a', ['b', 'leaf']],
      ['b', ['a', 'leaf']],
      ['self', ['self']],
    ])
    expect(cyclesOf(graph)).toEqual([['a', 'b', 'a'], ['self', 'self']])
  })

  it('checks the live client and plugin graph including lazy loads', () => {
    const root = fileURLToPath(new URL('../', import.meta.url))
    const { graph, cycles, violations } = auditWorkspace(root)
    expect(graph.has('main.ts')).toBe(true)
    expect(graph.has('../../../packages/plugin-api/src/index.ts')).toBe(true)
    expect(graph.get('05.modules/reader/views.ts')).toContain('05.modules/reader/ui/book-reader-view.vue')
    expect(cycles).toEqual([])
    expect(violations).toEqual([])
  })
})
