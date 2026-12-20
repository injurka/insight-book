import { request } from '@playwright/test'
import { getAdminToken } from './fixtures'

// Reuse this run's test login even when Playwright replaces a worker after failure.
export default async function setup() {
  const api = await request.newContext({ baseURL: `http://127.0.0.1:${process.env.E2E_SERVER_PORT || 4455}` })
  try {
    process.env.INSIGHT_E2E_ADMIN_TOKEN = await getAdminToken(api)
  }
  finally {
    await api.dispose()
  }
}
