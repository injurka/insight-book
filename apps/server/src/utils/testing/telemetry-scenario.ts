/* eslint-disable antfu/no-top-level-await */
import { close, getClient } from '@sentry/bun'
import { captureServerException, flushServerTelemetry, initServerTelemetry } from '../telemetry'

const envelopes: string[] = []
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  if (new URL(String(input)).hostname !== 'sentry.example' || init?.method !== 'POST')
    throw new Error('Unexpected fetch in telemetry test')

  envelopes.push(await new Response(init.body).text())

  return new Response(null, { status: 200 })
}, { preconnect: fetch.preconnect })

initServerTelemetry()
const client = getClient()
initServerTelemetry()
const initializedOnce = Boolean(client && client === getClient())

captureServerException(new Error('Telemetry test failure'), {
  requestId: 'request-telemetry-123',
  userId: 42,
  method: 'GET',
  path: '/api/books',
  extra: { code: 'TEST' },
})

await flushServerTelemetry()
await close()
await Bun.write(Bun.stdout, JSON.stringify({ initializedOnce, envelopes }))
