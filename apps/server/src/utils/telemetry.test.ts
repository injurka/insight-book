import { expect, it } from 'bun:test'
import { captureServerException, flushServerTelemetry } from './telemetry'

it('includes the server error and request context in the Sentry envelope', async () => {
  // The SDK installs process-global integrations and is kept in a separate process.
  const subprocess = Bun.spawn({
    cmd: [Bun.argv[0], '--no-env-file', new URL('./testing/telemetry-scenario.ts', import.meta.url).pathname],
    env: { ...Bun.env, SENTRY_DSN: 'https://test@sentry.example/1', SENTRY_ENVIRONMENT: 'test', LOG_LEVEL: 'silent' },
    stdout: 'pipe',
    stderr: 'pipe',
    signal: AbortSignal.timeout(10_000),
  })
  const [code, stdout, stderr] = await Promise.all([
    subprocess.exited,
    new Response(subprocess.stdout).text(),
    new Response(subprocess.stderr).text(),
  ])

  expect(code, stderr).toBe(0)
  expect(stdout, stderr).not.toBeEmpty()
  const result = JSON.parse(stdout) as { initializedOnce: boolean, envelopes: string[] }
  expect(result.initializedOnce).toBe(true)
  const eventEnvelopes = result.envelopes
    .map(envelope => envelope.split('\n'))
    .filter(([, item]) => JSON.parse(item!).type === 'event')
  expect(eventEnvelopes).toHaveLength(1)
  const [, , payload] = eventEnvelopes[0]!
  expect(JSON.parse(payload!)).toMatchObject({
    environment: 'test',
    exception: { values: [expect.objectContaining({ type: 'Error', value: 'Telemetry test failure' })] },
    tags: { 'request_id': 'request-telemetry-123', 'http.method': 'GET', 'http.path': '/api/books' },
    user: { id: '42' },
    extra: { code: 'TEST' },
  })
}, 12_000)

it('allows exception reporting and flushing before initialization', async () => {
  expect(() => captureServerException(new Error('test'))).not.toThrow()
  await expect(flushServerTelemetry()).resolves.toBeUndefined()
})
