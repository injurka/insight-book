import type { StorageStream } from './storage.service'
import { Readable } from 'node:stream'
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { logger } from '../utils/logger'
import { instrumentS3 } from './s3-diagnostics'

export interface S3Config {
  target?: 'media' | 'dump'
  bucket: string
  region: string
  endpoint?: string
  accessKey: string
  secretKey: string
}

const S3_DELETE_CONCURRENCY = 8
const STREAM_BUFFER_BYTES = 64 * 1024

class S3Service {
  private client: S3Client
  private bucket: string

  constructor(config: S3Config) {
    this.bucket = config.bucket
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
      forcePathStyle: true,
      requestStreamBufferSize: STREAM_BUFFER_BYTES,
    })
    instrumentS3(this.client, config.target ?? 'media')
  }

  async uploadStream(key: string, stream: StorageStream) {
    // The AWS SDK's server transport expects a Node readable with backpressure.
    const body = Readable.from(stream.body, { objectMode: false, highWaterMark: STREAM_BUFFER_BYTES })

    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: stream.size,
        ContentType: stream.contentType,
      }))
    }
    finally {
      body.destroy()
    }
  }

  async uploadFile(key: string, buffer: Uint8Array | Buffer | ArrayBuffer, contentType?: string) {
    const bodyData = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer

    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: bodyData,
      ContentType: contentType || 'application/octet-stream',
    }))
  }

  async deleteFile(key: string, strict = false) {
    try {
      await this.client.send(new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }))
    }
    catch (error) {
      if (strict)
        throw error

      logger.error('[S3] Delete failed')
    }
  }

  async deleteFolder(prefix: string, strict = false) {
    try {
      const keys = await this.listFilesInFolder(prefix, { strict })

      for (let index = 0; index < keys.length; index += S3_DELETE_CONCURRENCY) {
        const batch = keys.slice(index, index + S3_DELETE_CONCURRENCY)
        await Promise.all(batch.map(key => this.deleteFile(key, strict)))
      }
    }
    catch (error) {
      if (strict)
        throw error

      logger.error('[S3] DeleteFolder failed')
    }
  }

  async getFile(key: string): Promise<{ buffer: Uint8Array, contentType: string } | null> {
    const result = await this.readObject(key)

    if (!result?.Body)
      return null

    return {
      buffer: await result.Body.transformToByteArray(),
      contentType: result.ContentType || 'application/octet-stream',
    }
  }

  async openStream(key: string): Promise<StorageStream | null> {
    const result = await this.readObject(key)

    if (!result?.Body)
      return null

    if (result.ContentLength == null)
      throw new Error(`Missing object length for ${key}`)

    return {
      body: result.Body.transformToWebStream(),
      size: result.ContentLength,
      contentType: result.ContentType || 'application/octet-stream',
    }
  }

  private async readObject(key: string) {
    try {
      const response = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }))

      return response
    }
    catch (error: unknown) {
      const err = error as Error & { name?: string, $metadata?: { httpStatusCode?: number } }

      if (err.name === 'NoSuchKey' || err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
        return null
      }

      throw error
    }
  }

  async checkConnection(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }))
    }
    catch (error: unknown) {
      const err = error as Error & { name?: string, $metadata?: { httpStatusCode?: number } }

      if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
        logger.info(`⚠️ Bucket '${this.bucket}' not found. Attempting to create it...`)

        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }))
          logger.info(`✅ Bucket '${this.bucket}' created successfully.`)
        }
        catch (createError) {
          logger.error(`❌ Failed to create bucket '${this.bucket}'. Check your credentials and permissions.`)
          throw createError
        }
      }
      else {
        throw error
      }
    }
  }

  async listDumpFolders(prefix: string): Promise<string[]> {
    try {
      const response = await this.client.send(new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix.endsWith('/') ? prefix : `${prefix}/`,
        Delimiter: '/',
      }))

      return response.CommonPrefixes?.map(p => p.Prefix as string).filter(Boolean) || []
    }
    catch {
      logger.error('[S3] ListDumpFolders failed')

      return []
    }
  }

  async sizeBytes(prefix: string) {
    let token: string | undefined
    let bytes = 0
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }))

      for (const entry of page.Contents ?? [])bytes += entry.Size ?? 0

      token = page.NextContinuationToken
    } while (token)

    return bytes
  }

  async listFilesInFolder(prefix: string, options?: { strict?: boolean }): Promise<string[]> {
    try {
      let isTruncated = true
      let continuationToken: string | undefined
      const allKeys: string[] = []

      while (isTruncated) {
        const response = await this.client.send(new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }))

        const keys = response.Contents?.map(item => item.Key as string).filter(Boolean) || []
        allKeys.push(...keys)

        isTruncated = response.IsTruncated || false
        continuationToken = response.NextContinuationToken
      }

      return allKeys
    }
    catch (error) {
      if (options?.strict)
        throw error

      logger.error('[S3] ListFilesInFolder failed')

      return []
    }
  }
}

/** Media S3 singleton — uses S3_* env vars for uploads (books, covers, avatars). */
export const s3Service = new S3Service({
  bucket: process.env.S3_BUCKET || 'insight-book-bucket',
  region: process.env.S3_REGION || 'default',
  endpoint: process.env.S3_ENDPOINT,
  accessKey: process.env.S3_ACCESS_KEY || '',
  secretKey: process.env.S3_SECRET_KEY || '',
})

export { S3Service }
