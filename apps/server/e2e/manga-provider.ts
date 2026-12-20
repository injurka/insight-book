import sharp from 'sharp'

// Only the external inference endpoint is simulated. The API still processes
// real uploads, prepares the image, crops regions and stores the OCR output.
const fixtures = {
  regular: [800, 1200, 'png'],
  duplicate: [801, 1200, 'png'],
  plain: [802, 1200, 'png'],
  empty: [803, 1200, 'jpeg'],
  retry: [804, 1200, 'png'],
  avif: [720, 1080, 'avif'],
  rotated: [1200, 805, 'jpeg'],
  large: [4000, 6000, 'webp'],
  strip: [1000, 15000, 'webp'],
} as const

let failNext = true
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
  async fetch(request) {
    if (request.method === 'GET') {
      const name = new URL(request.url).pathname.slice(1)

      if (!name)
        return new Response('OK')

      const fixture = Object.entries(fixtures).find(([key]) => key === name)

      if (!fixture)
        return new Response(null, { status: 404 })

      const [width, height, format] = fixture[1]
      const image = sharp({ create: { width, height, channels: 3, background: '#eee' } })

      if (name === 'rotated')
        image.withMetadata({ orientation: 6 })

      const bytes = await image.toFormat(format).toBuffer()

      return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': `image/${format}` } })
    }

    const body = await request.json() as { model: string, messages: { content: { image_url: { url: string } }[] }[] }
    const result = (choice: object) => Response.json({ choices: [choice] })

    if (body.model !== 'glm-ocr') {
      const crops = body.messages[0].content
      const count = Array.isArray(crops) ? crops.length - 1 : 1

      return result({ message: { content: JSON.stringify(Array.from({ length: count }).fill('Hello world.')) } })
    }

    const [mime, bytes] = body.messages[0].content[1].image_url.url.split(',')
    const { width, height, format } = await sharp(Buffer.from(bytes, 'base64')).metadata()

    if (mime !== `data:image/${format};base64`)
      return new Response('Wrong MIME type', { status: 400 })

    if (width === 804) {
      failNext = !failNext

      if (!failNext)
        return new Response('Temporary failure', { status: 503 })
    }

    if (width === 802)
      return result({ message: { content: 'Hello world.\nSecond line.' } })

    if (width === 803)
      return result({ glm_ocr_detail: { layout_details: [[]] } })

    const boxes = (width === 801 ? [0.5, 0.1] : [0.5]).map(x => ({
      content: 'Hello world.',
      bbox_2d: [width * x, height / 2, width * (x + 0.25), height * 0.6],
    }))

    return result({ glm_ocr_detail: { layout_details: [boxes] } })
  },
})
