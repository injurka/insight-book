import type { VitePWA } from 'vite-plugin-pwa'
import { criticalFontPaths } from '../lib/font-assets.ts'

export function pwaCfg(revision: string, shell: Set<string>) {
  return {
    strategies: 'injectManifest',
    srcDir: '01.shared/workers/service',
    filename: 'sw.ts',
    registerType: 'prompt',
    base: '/',
    scope: '/',
    includeAssets: ['favicon.ico'],
    manifest: {
      name: 'InsightBook',
      short_name: 'InsightBook',
      description: 'Да здравствуют ваши заметки',
      theme_color: '#0d1117',
      background_color: '#0d1117',
      lang: 'ru',
      icons: [{
        src: 'pwa-64x64.png',
        sizes: '64x64',
        type: 'image/png',
      }, {
        src: 'pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
      }, {
        src: 'maskable-icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      }],
    },
    injectManifest: {
      buildPlugins: {
        vite: [{
          name: 'pwa-service-worker-code-splitting',
          config(config) {
            // vite-plugin-pwa still uses the deprecated Rolldown option.
            const output = config.build?.rollupOptions?.output

            for (const options of Array.isArray(output) ? output : [output]) {
              if (options?.inlineDynamicImports === true) {
                delete options.inlineDynamicImports
                options.codeSplitting = false
              }
            }
          },
        }],
      },
      // Precache only the offline-bootable App Shell + critical fonts; lazy
      // routes, modals, plugins, CJK fonts, and images are cached on first use
      // by the Service Worker's CacheFirst / StaleWhileRevalidate runtime routes.
      globPatterns: [
        'index.html',
        'favicon.ico',
        'apple-touch-icon-*.png',
        'configs/app-config.js',
        'fonts/fonts.css',
        'fonts/split-v2/*/result-critical.css',
        'assets/*.{js,css}',
        'remoteEntry*.js',
      ],
      manifestTransforms: [
        async (entries) => {
          const manifest = entries.filter(entry => !entry.url.startsWith('assets/') || shell.has(entry.url))
          const urls = new Set(manifest.map(entry => entry.url))
          const missing = [...shell].filter(name => !urls.has(name))

          if (missing.length)
            throw new Error(`Incomplete offline app shell: ${missing.join(', ')}`)

          return { manifest, warnings: [] }
        },
      ],
      globIgnores: [
        'emojis/**',
        'manifest**.webmanifest',
        'fonts/**/*.woff2',
        'fonts/**/*.html',
        'fonts/**/reporter.json',
        'fonts/**/result.css',
        'fonts/**/result-trimmed.css',
        'fonts/**/result-cjk.css',
        'assets/eruda-*.js',
      ],
      maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
      dontCacheBustURLsMatching: /[-.][\w-]{8}\.(?:js|css|mjs|woff2?|png|webp|svg)$/,
      additionalManifestEntries: [
        ...criticalFontPaths().map(url => ({ url, revision: null })),
        {
          url: '/',
          revision,
        },
      ],
    },
    devOptions: {
      enabled: false,
      type: 'module',
      navigateFallback: 'index.html',
    },
  } satisfies Parameters<typeof VitePWA>[0]
}
