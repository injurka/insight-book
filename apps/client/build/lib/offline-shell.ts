import type { Plugin } from 'vite'

/**
 * Vite and Module Federation can rename entry points. Derive the minimum
 * boot graph from the actual output rather than guessing hashed file names.
 */
export function collectOfflineShell(files: Set<string>): Plugin {
  return {
    name: 'insight-offline-shell',
    apply: 'build',
    writeBundle(_, bundle) {
      files.clear()
      const html = bundle['index.html']

      if (html?.type !== 'asset')
        throw new Error('Missing index.html for offline shell')

      const add = (name: string) => {
        if (files.has(name))
          return

        files.add(name)
        const chunk = bundle[name]

        if (chunk?.type !== 'chunk')
          return

        for (const dep of chunk.imports)
          add(dep)

        // Shared providers are dynamic imports of the host's federation map.
        // On first install the worker may not yet control the tab that fetched them.
        if (/^_virtual_mf[-_]/.test(chunk.name)) {
          for (const dep of chunk.dynamicImports)
            add(dep)
        }

        for (const css of chunk.viteMetadata?.importedCss ?? [])
          files.add(css)
      }

      for (const [, path] of String(html.source).matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g))
        add(path)

      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk')
          continue

        if (chunk.isEntry || /^(?:remoteEntry|_virtual_mf[-_]|library|07\.views|reader|book(?:-|$)|manga-reader-view|bubble-popover|grammar-popover|pwa\.service|(?:ru|en|zh)$)/.test(chunk.name))
          add(chunk.fileName)
      }

      if (!files.size)
        throw new Error('Empty offline app shell')
    },
  }
}
