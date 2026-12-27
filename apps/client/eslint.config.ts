import { insightBookVueConfig } from '@injurka/insight-book-eslint-config/vue'
import { boundaries, graph } from './build/architecture/eslint.ts'

const config: ReturnType<typeof insightBookVueConfig> = insightBookVueConfig({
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
}).append({
  name: 'client/architecture',
  files: ['src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,vue}'],
  plugins: { architecture: { rules: { boundaries, graph } } },
  rules: { 'architecture/boundaries': 'error' },
}, {
  name: 'client/architecture/workspace',
  files: ['src/main.ts'],
  rules: { 'architecture/graph': 'error' },
})

export default config
