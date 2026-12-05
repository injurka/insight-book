import { expect, it } from 'bun:test'
import { assertSafeOutboundUrl, createPinnedLookup, isPrivateOrReservedIp, pinnedFetch, resolveSafeOutboundUrl } from './outbound-url'

it('always returns the pinned IP from createPinnedLookup without re-resolving DNS', () => {
  const lookup = createPinnedLookup({
    url: new URL('https://api.example.com/v1/chat/completions'),
    hostname: 'api.example.com',
    address: '93.184.216.34',
    family: 4,
    pinned: true,
  })

  let singleResult: { address: string | unknown, family?: number } | null = null
  lookup('attacker-rebind.example', {}, (_err, address, family) => {
    singleResult = { address, family }
  })
  expect(singleResult!).toEqual({ address: '93.184.216.34', family: 4 })

  let allResult: unknown = null
  lookup('attacker-rebind.example', { all: true }, (_err, addresses) => {
    allResult = addresses
  })
  expect(allResult).toEqual([{ address: '93.184.216.34', family: 4 }])
})

it('connects to the pinned IP while preserving the original Host header and blocks redirects', async () => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname === '/redirect') {
        return new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/latest/meta-data/' } })
      }

      return Response.json({
        ok: true,
        host: request.headers.get('Host'),
        body: await request.text(),
      })
    },
  })
  const { port } = server

  try {
    const fakeHostUrl = new URL(`http://rebind-protected.invalid:${port}/v1/chat`)
    const targetOverride = {
      url: fakeHostUrl,
      hostname: 'rebind-protected.invalid',
      address: '127.0.0.1',
      family: 4 as const,
      pinned: true,
    }

    const res = await pinnedFetch(fakeHostUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
      disallowRedirects: true,
      targetOverride,
    })

    expect(res.status).toBe(200)
    const json = await res.json() as { ok: boolean, host: string, body: string }
    expect(json.ok).toBe(true)
    expect(json.host).toBe(`rebind-protected.invalid:${port}`)
    expect(json.body).toBe('{"hello":"world"}')

    const redirectUrl = new URL(`http://rebind-protected.invalid:${port}/redirect`)
    await expect(pinnedFetch(redirectUrl.toString(), {
      method: 'POST',
      disallowRedirects: true,
      targetOverride: { ...targetOverride, url: redirectUrl },
    })).rejects.toThrow('redirects are not allowed')
  }
  finally {
    await server.stop(true)
  }
})

it('rejects private addresses and credentials before connecting', async () => {
  await expect(resolveSafeOutboundUrl('http://127.0.0.1:11434/api/chat')).rejects.toThrow()
  await expect(resolveSafeOutboundUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow()
  await expect(resolveSafeOutboundUrl('http://user:pass@93.184.216.34/v1')).rejects.toThrow()
})

it('detects private, loopback, link-local, and IPv4-mapped IPv6 ranges', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.5.1',
    '192.168.1.10',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ]) {
    expect(isPrivateOrReservedIp(ip)).toBe(true)
  }

  expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false)
  expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false)
})

it('blocks internal hosts, metadata endpoints, credentials, and non-HTTP schemes', async () => {
  for (const badUrl of [
    'http://127.0.0.1:11434/v1',
    'http://localhost:4445/api/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5:8080/v1',
    'http://[::1]:8000/v1',
    'https://user:pass@example.com/v1',
    'file:///etc/passwd',
  ]) {
    await expect(assertSafeOutboundUrl(badUrl)).rejects.toThrow()
  }
})
