import { expect, it } from 'bun:test'
import { S3Service } from '../../services/s3.service'

// The SDK adds chunk lengths and a checksum trailer on the wire. An S3
// endpoint strips this transfer framing before storing the object.
function decodeAwsBody(data: ArrayBuffer) {
  const input = Buffer.from(data)
  const chunks: Buffer[] = []
  let offset = 0

  while (offset < input.length) {
    const end = input.indexOf('\r\n', offset)
    const length = Number.parseInt(input.toString('ascii', offset, end), 16)

    if (end < 0 || !Number.isSafeInteger(length) || length < 0)
      throw new Error('Invalid S3 chunk')

    if (!length)
      return Buffer.concat(chunks)

    chunks.push(input.subarray(end + 2, end + 2 + length))
    offset = end + length + 4
  }

  throw new Error('Missing S3 trailer')
}

it('transfers a large object in both directions via the S3 SDK using a loopback endpoint', async () => {
  const bytes = new Uint8Array(2 * 1024 * 1024 + 19).map((_, i) => i % 251)
  let stored: ArrayBuffer | Buffer<ArrayBuffer> | undefined
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (request.method === 'PUT') {
        const body = await request.arrayBuffer()
        stored = request.headers.get('content-encoding')?.includes('aws-chunked') ? decodeAwsBody(body) : body

        return new Response(null, { status: 200 })
      }

      return new Response(stored, { headers: { 'Content-Type': 'application/octet-stream' } })
    },
  })

  try {
    const s3 = new S3Service({
      bucket: 'local',
      region: 'us-east-1',
      endpoint: server.url.href,
      accessKey: 'test',
      secretKey: 'test',
    })
    await s3.uploadStream('plugins/test.zip', {
      body: new Blob([bytes]).stream(),
      size: bytes.byteLength,
      contentType: 'application/octet-stream',
    })
    const obj = await s3.openStream('plugins/test.zip')
    expect(obj?.size).toBe(bytes.length)
    let offset = 0

    for await (const chunk of obj!.body) {
      expect(Buffer.compare(chunk, bytes.subarray(offset, offset + chunk.length))).toBe(0)
      offset += chunk.length
    }

    expect(offset).toBe(bytes.length)
  }
  finally {
    server.stop(true)
  }
})
