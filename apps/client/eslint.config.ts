import { insightBookVueConfig } from '@injurka/insight-book-eslint-config/vue'

const layers = ['01.shared', '02.kit', '03.domain', '04.features', '05.modules', '06.layouts', '07.views']

export default insightBookVueConfig({
  ignores: [
    '**/dist-tauri/**',
    '**/assets/**',
    '**/public/**',
    '**/vite-env.d.ts',
    '**/src-tauri/**',
    '**/*.md',
    'auto-imports.d.ts',
    'bun.lock',
  ],
}).append(...layers.slice(0, -1).map((layer, index) => ({
  name: `client/layers/${layer}`,
  files: [`src/${layer}/**/*.{ts,vue}`],
  ignores: ['**/*.{spec,test,stories}.ts'],
  rules: {
    'no-restricted-imports': ['error' as const, {
      patterns: [{
        group: layers.slice(index + 1).flatMap(higher => [`~/${higher}/**`, `**/${higher}/**`]),
        message: 'Compose higher-level modules in the application or pass the dependency through an interface.',
      }, ...(layer === '02.kit'
        ? [{ group: ['~/01.shared/store/**'], message: 'Pass view data and handlers to the UI kit.' }]
        : [])],
    }] as const,
  },
})))
