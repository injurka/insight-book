import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createPinnedLookup, pinnedFetch, resolveSafeOutboundUrl } from './outbound-url'

describe('outbound-url pinned-IP SSRF transport', () => {
  let server: http.Server
  let port = 0
  let lastHostHeader = ''

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastHostHeader = String(req.headers.host || '')

      if (req.url === '/redirect') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
        res.end()

        return
      }

      const chunks: Buffer[] = []
      req.on('data', chunk => chunks.push(Buffer.from(chunk)))
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          ok: true,
          host: lastHostHeader,
          body: Buffer.concat(chunks).toString('utf8'),
        }))
      })
    })

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()

        if (addr && typeof addr === 'object')
          port = addr.port

        resolve()
      })
    })
  })

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
  })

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
  })

  it('rejects private IP literals and cloud metadata hostnames before connecting', async () => {
    await expect(resolveSafeOutboundUrl('http://127.0.0.1:11434/api/chat')).rejects.toThrow()
    await expect(resolveSafeOutboundUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow()
    await expect(resolveSafeOutboundUrl('http://user:pass@93.184.216.34/v1')).rejects.toThrow()
  })
})
