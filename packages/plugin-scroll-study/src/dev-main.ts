import { createSandboxApp } from '@injurka/insight-book-plugin-api/testing'
import plugin from './index'

if (import.meta.env.DEV) {
  void import('../../../apps/client/public/fonts/split-v2/regular/result-critical.css')
  void import('../../../apps/client/public/fonts/split-v2/medium/result-critical.css')
  void import('../../../apps/client/public/fonts/split-v2/semibold/result-critical.css')
}

const app = createSandboxApp({ plugin })
app.mount('#app')
