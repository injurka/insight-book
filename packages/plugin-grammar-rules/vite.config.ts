import { fileURLToPath, URL } from 'node:url'
import { hoverCapabilityPostcss } from '@injurka/insight-book-postcss-hover'
import { federation } from '@module-federation/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig(({ command }) => ({
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('../../apps/client/src', import.meta.url)),
    },
  },
  plugins: [
    vue(),
    ...(command === 'build'
      ? [
          federation({
            name: 'plugin_grammar_rules',
            filename: 'remoteEntry.js',
            exposes: {
              './Plugin': './src/index.ts',
            },
            shared: {
              'vue': { singleton: true },
              'vue-router': { singleton: true },
              'vue-i18n': { singleton: true },
              'pinia': { singleton: true },
              '@injurka/insight-book-plugin-api': { singleton: true },
            },
            dts: false,
          }),
        ]
      : []),
  ],
  build: {
    target: 'esnext',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'hsk-basic', test: /hsk[1-3]-rules\.json/ },
            { name: 'hsk-intermediate', test: /hsk[4-6]-rules\.json/ },
            { name: 'hsk-advanced', test: /hsk[7-9]-rules\.json/ },
          ],
        },
      },
    },
    minify: true,
    cssCodeSplit: false,
  },
  css: {
    postcss: hoverCapabilityPostcss,
    preprocessorOptions: {
      scss: {
        additionalData: `@use '~/assets/scss/_setup.scss' as *;`,
      },
    },
  },
}))
