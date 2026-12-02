import { logger } from './logger'

const FFMPEG_TIMEOUT_MS = 30_000
const FFMPEG_MAX_OUTPUT_BYTES = 15 * 1024 * 1024
const FFMPEG_MAX_INPUT_BYTES = 20 * 1024 * 1024
const FFMPEG_MAX_CONCURRENCY = 2
const FFMPEG_MAX_QUEUE = 16

let activeFfmpegJobs = 0
const ffmpegQueue: Array<() => void> = []

async function acquireFfmpegSlot(): Promise<void> {
  if (activeFfmpegJobs < FFMPEG_MAX_CONCURRENCY) {
    activeFfmpegJobs += 1

    return
  }

  if (ffmpegQueue.length >= FFMPEG_MAX_QUEUE) {
    throw new Error('Audio processing queue is overloaded')
  }

  await new Promise<void>((resolve) => {
    ffmpegQueue.push(resolve)
  })
  activeFfmpegJobs += 1
}

function releaseFfmpegSlot(): void {
  activeFfmpegJobs = Math.max(0, activeFfmpegJobs - 1)
  const next = ffmpegQueue.shift()

  if (next)
    next()
}

interface FfmpegResult {
  exitCode: number
  stderr: string
  stdout: Buffer
}

export function isMp3Audio(inputBuffer: Buffer): boolean {
  function hasMpegFrameAt(offset: number): boolean {
    if (inputBuffer.length < offset + 4)
      return false

    const header = inputBuffer.readUInt32BE(offset)
    const hasFrameSync = ((header & 0xFFE00000) >>> 0) === 0xFFE00000
    const version = (header >>> 19) & 0b11
    const layer = (header >>> 17) & 0b11
    const bitrateIndex = (header >>> 12) & 0b1111
    const sampleRateIndex = (header >>> 10) & 0b11

    return hasFrameSync
      && version !== 0b01
      && layer !== 0
      && bitrateIndex !== 0
      && bitrateIndex !== 0b1111
      && sampleRateIndex !== 0b11
  }

  if (hasMpegFrameAt(0))
    return true

  if (inputBuffer.length < 10 || inputBuffer.toString('ascii', 0, 3) !== 'ID3')
    return false

  const tagSize = (inputBuffer[6] << 21) | (inputBuffer[7] << 14) | (inputBuffer[8] << 7) | inputBuffer[9]
  const frameOffset = 10 + tagSize

  return hasMpegFrameAt(frameOffset)
}

async function runFfmpeg(args: string[], inputBuffer: Buffer): Promise<FfmpegResult> {
  if (inputBuffer.length > FFMPEG_MAX_INPUT_BYTES) {
    throw new Error(`Audio buffer exceeds maximum allowed size (${FFMPEG_MAX_INPUT_BYTES} bytes)`)
  }

  await acquireFfmpegSlot()

  try {
    const process = Bun.spawn(['ffmpeg', '-hide_banner', '-nostdin', ...args], {
      stdin: inputBuffer,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: FFMPEG_TIMEOUT_MS,
      maxBuffer: FFMPEG_MAX_OUTPUT_BYTES,
    })

    const [exitCode, stdout, stderr] = await Promise.all([
      process.exited,
      new Response(process.stdout).arrayBuffer(),
      new Response(process.stderr).text(),
    ])

    return { exitCode, stderr, stdout: Buffer.from(stdout) }
  }
  finally {
    releaseFfmpegSlot()
  }
}

/**
 * Normalizes provider audio to MP3 for consistent HTMLAudioElement support,
 * including Android WebView. Already valid MP3 data is returned unchanged.
 */
export async function convertToMp3(inputBuffer: Buffer): Promise<Buffer> {
  if (inputBuffer.length === 0)
    throw new Error('Cannot transcode an empty audio buffer')

  if (isMp3Audio(inputBuffer)) {
    return inputBuffer
  }

  inputBuffer = unwrapNestedWav(inputBuffer)

  let result: FfmpegResult

  try {
    result = await runFfmpeg(['-loglevel', 'error', '-i', 'pipe:0', '-vn', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '48k', '-f', 'mp3', 'pipe:1'], inputBuffer)
  }
  catch (err) {
    logger.error({ err }, '[Audio Utility] Failed to run ffmpeg for MP3 transcoding')
    throw new Error('Failed to run ffmpeg for TTS audio transcoding', { cause: err })
  }

  if (result.exitCode !== 0 || !isMp3Audio(result.stdout)) {
    logger.error({ exitCode: result.exitCode, stderr: result.stderr }, '[Audio Utility] Failed to transcode audio to MP3')
    throw new Error('Failed to transcode TTS audio to MP3')
  }

  return result.stdout
}

/** Some TTS gateways wrap a complete WAV file as if it were raw PCM. */
export function unwrapNestedWav(inputBuffer: Buffer): Buffer {
  function isWav(buffer: Buffer): boolean {
    return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WAVE'
  }

  if (!isWav(inputBuffer))
    return inputBuffer

  for (let offset = 12; offset + 8 <= inputBuffer.length;) {
    const size = inputBuffer.readUInt32LE(offset + 4)
    const end = offset + 8 + size

    if (end > inputBuffer.length)
      return inputBuffer

    if (inputBuffer.toString('ascii', offset, offset + 4) === 'data') {
      const payload = inputBuffer.subarray(offset + 8, end)

      // Require a complete RIFF container, not just a coincidental PCM prefix.
      if (isWav(payload) && payload.readUInt32LE(4) + 8 === payload.length)
        return payload

      return inputBuffer
    }

    offset = end + (size % 2)
  }

  return inputBuffer
}

/**
 * Calculates audio duration through ffmpeg and returns seconds rounded to
 * hundredths. Duration is optional telemetry, so failures safely return 0.
 */
export async function getAudioDurationSeconds(inputBuffer: Buffer): Promise<number> {
  if (inputBuffer.length === 0)
    return 0

  try {
    const result = await runFfmpeg(['-i', 'pipe:0', '-f', 'null', '-'], inputBuffer)
    const matches = [...result.stderr.matchAll(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/g)]
    const lastMatch = matches.at(-1)

    if (lastMatch) {
      const hours = Number.parseFloat(lastMatch[1])
      const minutes = Number.parseFloat(lastMatch[2])
      const seconds = Number.parseFloat(lastMatch[3])
      const totalSeconds = hours * 3600 + minutes * 60 + seconds

      return Math.round(totalSeconds * 100) / 100
    }
  }
  catch (err) {
    logger.warn({ err }, '[Audio Utility] Failed to extract audio duration via ffmpeg')
  }

  return 0
}
