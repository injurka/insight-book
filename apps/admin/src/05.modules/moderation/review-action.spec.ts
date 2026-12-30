// @vitest-environment happy-dom
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { configureApi } from '~/01.shared/lib/api'
import ReviewAction from './review-action.vue'

vi.mock('@iconify/vue', () => ({ Icon: () => null }))

it('submits the preview revision and requires another review after a conflict', async () => {
  let revision = 0
  const decisions: unknown[] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')

    if (url.pathname === '/api/admin/reports/audit')
      return Response.json({ total: 0, data: [] })

    if (url.pathname === '/api/admin/books/7/review') {
      return Response.json({
        title: 'Revised title',
        author: 'Writer',
        language: 'en',
        series: 'Vols',
        seriesNumber: 2,
        description: { en: 'Reviewed annotation', ru: 'Аннотация' },
        tags: ['adventure'],
        difficulty: 'B1',
        type: 'epub',
        revision,
        publicStatus: 'pending',
        totalPages: 12,
        pages: [],
        coverUrl: null,
        bytes: 42,
      })
    }

    if (url.pathname === '/api/admin/books/7/public-status' && init?.method === 'PATCH') {
      decisions.push(JSON.parse(String(init.body)))

      return Response.json({ error: 'Книга изменилась' }, { status: 409 })
    }

    throw new Error(`Unexpected request ${url.pathname}`)
  }
  configureApi({ fetchImpl: fetchImpl as typeof fetch })
  const host = document.createElement('div')
  const done = vi.fn()
  const app = createApp(ReviewAction, { bookId: 7, title: 'Old title', onDone: done })
  app.use(createPinia())
  app.component('RouterLink', { render: () => null })
  document.body.append(host)
  app.mount(host)

  try {
    const dialog = document.querySelector('dialog')!

    for (const nextRevision of [0, 3]) {
      revision = nextRevision
      host.querySelector('button')!.click()
      await nextTick()
      await vi.waitFor(() => expect(dialog.querySelector('h2')?.textContent).toContain('Revised title'))
      expect(dialog.textContent).toContain('Аннотация')
      expect(dialog.textContent).toContain('Writer')
      expect(dialog.textContent).toContain('Vols')
      expect(dialog.textContent).toContain('Reviewed annotation')
      expect(dialog.textContent).toContain('adventure')
      expect(dialog.textContent).toContain('B1')
      const approve = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent.includes('Одобрить'))
      approve!.click()
      await vi.waitFor(() => expect(dialog.textContent).toContain('Книга изменилась'))
      expect(dialog.open).toBe(true)
      dialog.close()
    }

    expect(decisions).toEqual([{ status: 'approved', revision: 0 }, { status: 'approved', revision: 3 }])
    expect(done).not.toHaveBeenCalled()
  }
  finally {
    app.unmount()
    host.remove()
    configureApi({ fetchImpl: globalThis.fetch })
  }
})
