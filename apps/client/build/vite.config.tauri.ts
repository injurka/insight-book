import { fileURLToPath, URL } from 'node:url'
import { hoverCapabilityPostcss } from '@injurka/insight-book-postcss-hover'
import { federation } from '@module-federation/vite'
import Vue from '@vitejs/plugin-vue'
import AutoImport from 'unplugin-auto-import/vite'
import Icons from 'unplugin-icons/vite'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import packageJson from '../package.json' with { type: 'json' }
import { autoImportOptionsCfg } from './cfg/auto-import.ts'
import { iconsCfg } from './cfg/icons.ts'
import { cjkFontStyles } from './lib/font-assets.ts'
import { onBuildWarning, visualizerPlugin } from './lib/helpers.ts'

const host = process.env.TAURI_DEV_HOST
const appVersion = process.env.VITE_APP_VERSION || packageJson.version
const tauriApiUrl = process.env.VITE_API_URL && !process.env.VITE_API_URL.includes('localhost') && !process.env.VITE_API_URL.includes('127.0.0.1')
  ? process.env.VITE_API_URL
  : 'https://insight-book-api.limited-dissolve.ru'
const tauriCdnUrl = process.env.VITE_CDN_URL && !process.env.VITE_CDN_URL.includes('localhost')
  ? process.env.VITE_CDN_URL
  : 'https://cdn.insight-book.ru'

export default defineConfig({
  base: './',
  root: fileURLToPath(new URL('../src', import.meta.url)),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  envDir: fileURLToPath(new URL('../', import.meta.url)),
  define: {
    '__APP_VERSION__': JSON.stringify(appVersion),
    '__BUILD_DATE__': JSON.stringify(new Date().toISOString()),
    '__TAURI_BUILD__': JSON.stringify(true),
    'import.meta.env.VITE_API_URL': JSON.stringify(tauriApiUrl),
    'import.meta.env.VITE_CDN_URL': JSON.stringify(tauriCdnUrl),
  },

  resolve: {
    dedupe: ['vue', 'vue-i18n', 'vue-router', 'pinia', '@injurka/insight-book-plugin-api'],
    alias: {
      '~': fileURLToPath(new URL('../src', import.meta.url)),
      '@injurka/insight-book-plugin-today': fileURLToPath(new URL('../../../packages/plugin-today/src', import.meta.url)),
      '@injurka/insight-book-plugin-reading-insights': fileURLToPath(new URL('../../../packages/plugin-reading-insights/src', import.meta.url)),
      '@injurka/insight-book-plugin-grammar-rules': fileURLToPath(new URL('../../../packages/plugin-grammar-rules/src', import.meta.url)),
      '@injurka/insight-book-plugin-dialogue-trainer': fileURLToPath(new URL('../../../packages/plugin-dialogue-trainer/src', import.meta.url)),
      '@injurka/insight-book-plugin-chinese-analyzer': fileURLToPath(new URL('../../../packages/plugin-chinese-analyzer/src', import.meta.url)),
      '@injurka/insight-book-plugin-russian-analyzer': fileURLToPath(new URL('../../../packages/plugin-russian-analyzer/src', import.meta.url)),
    },
  },

  optimizeDeps: {
    include: ['vue', 'vue-i18n', 'vue-router', 'pinia'],
  },

  plugins: [
    Vue(),
    cjkFontStyles(),
    VitePWA({ disable: true }),
    federation({
      name: 'insight_book_host',
      dts: false,
      shared: {
        'vue': { singleton: true },
        'vue-router': { singleton: true },
        'vue-i18n': { singleton: true },
        'pinia': { singleton: true },
        '@injurka/insight-book-plugin-api': { singleton: true },
      },
    }),
    AutoImport(autoImportOptionsCfg),
    Icons(iconsCfg),
    ...visualizerPlugin('renderer', 'dist-tauri'),
  ],

  css: {
    postcss: hoverCapabilityPostcss,
    preprocessorOptions: {
      scss: {
        additionalData: `@use '~/assets/scss/_setup.scss' as *;`,
      },
    },
  },

  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },

  build: {
    outDir: fileURLToPath(new URL('../dist-tauri', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      onwarn: onBuildWarning,
      input: {
        main: fileURLToPath(new URL('../src/index.html', import.meta.url)),
      },
    },
  },
})
