import { insightBookVueConfig } from '@injurka/insight-book-eslint-config/vue'

export default insightBookVueConfig({
  ignores: [
    '**/assets/**',
    '**/vite-env.d.ts',
    '**/auto-imports.d.ts',
    'bun.lock',
  ],
}).append({
  rules: {
    'no-alert': 'off',
  },
})
