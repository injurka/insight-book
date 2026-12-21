import type { S3Config } from './s3.service'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DUMP_STORAGE, DUMPS_PATH, UPLOAD_STORAGE, UPLOADS_PATH } from '../config'
import { S3Service, s3Service } from './s3.service'

export interface StorageStream {
  body: AsyncIterable<Uint8Array>
  size: number
  contentType: string
}

export async function writeStorageStream(filePath: string, stream: StorageStream) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${crypto.randomUUID()}.part`

  try {
    await writeCompleteFile(temporary, stream)
    await fs.rename(temporary, filePath)
  }
  finally {
    await fs.rm(temporary, { force: true })
  }
}

async function writeCompleteFile(filePath: string, stream: StorageStream) {
  const writer = Bun.file(filePath).writer({ highWaterMark: 64 * 1024 })
  let written = 0

  try {
    for await (const chunk of stream.body) {
      writer.write(chunk)
      await writer.flush()
      written += chunk.byteLength
    }

    if (written !== stream.size)
      throw new Error(`Incomplete file: expected ${stream.size} bytes, got ${written}`)
  }
  finally {
    await writer.end()
  }
}

export interface IStorageService {
  openStream: (key: string) => Promise<StorageStream | null>
  uploadStream: (key: string, stream: StorageStream) => Promise<void>
  sizeBytes: (prefix?: string) => Promise<number>
  uploadFile: (key: string, buffer: Uint8Array | Buffer | ArrayBuffer, contentType?: string) => Promise<string>
  deleteFile: (key: string, strict?: boolean) => Promise<void>
  deleteFolder: (prefix: string, strict?: boolean) => Promise<void>
  getFile: (key: string) => Promise<{ buffer: Uint8Array, contentType: string } | null>
  listDumpFolders: (prefix: string) => Promise<string[]>
  listFilesInFolder: (prefix: string, options?: { strict?: boolean }) => Promise<string[]>
}

export function resolveSafeStoragePath(rootDir: string, key: string): string {
  if (!key || key.includes('\0') || key.includes('\\')) {
    throw new Error(`Invalid storage key: "${key}"`)
  }

  const normalizedKey = key.replace(/^\/+/, '')

  if (!normalizedKey) {
    throw new Error('Storage key cannot resolve to root directory')
  }

  const segments = normalizedKey.split('/')

  if (segments.some(seg => seg === '..' || seg === '.')) {
    throw new Error(`Path traversal detected in storage key: "${key}"`)
  }

  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(resolvedRoot, normalizedKey)

  if (resolvedTarget === resolvedRoot || !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Resolved storage path escapes root directory: "${key}"`)
  }

  return resolvedTarget
}

export class LocalStorageService implements IStorageService {
  private readonly rootPath: string

  constructor(rootPath: string) {
    this.rootPath = path.resolve(rootPath)
  }

  async openStream(key: string) {
    const file = Bun.file(resolveSafeStoragePath(this.rootPath, key))

    if (!await file.exists())
      return null

    return { body: file.stream(), size: file.size, contentType: file.type || 'application/octet-stream' }
  }

  async uploadStream(key: string, stream: StorageStream) {
    await writeStorageStream(resolveSafeStoragePath(this.rootPath, key), stream)
  }

  async sizeBytes(prefix = '') {
    const root = prefix ? resolveSafeStoragePath(this.rootPath, prefix.replace(/\/+$/, '')) : this.rootPath
    let bytes = 0

    try {
      const dir = await fs.lstat(root)

      if (!dir.isDirectory())
        return 0

      for await (const file of new Bun.Glob('**/*').scan({
        cwd: root,
        absolute: true,
        dot: true,
        onlyFiles: true,
        followSymlinks: false,
      })) {
        const stat = await fs.lstat(file)

        if (stat.isFile())
          bytes += stat.size
      }
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error
    }

    return bytes
  }

  async uploadFile(key: string, buffer: Uint8Array | Buffer | ArrayBuffer, _contentType?: string): Promise<string> {
    const fullPath = resolveSafeStoragePath(this.rootPath, key)
    const dir = path.dirname(fullPath)

    try {
      await fs.access(dir)
    }
    catch {
      await fs.mkdir(dir, { recursive: true })
    }

    await Bun.write(fullPath, buffer)

    return key
  }

  async deleteFile(key: string, strict = false): Promise<void> {
    const fullPath = resolveSafeStoragePath(this.rootPath, key)

    try {
      await fs.rm(fullPath, { force: true })
    }
    catch (error) {
      if (strict)
        throw error
    }
  }

  async deleteFolder(prefix: string, strict = false): Promise<void> {
    const fullPath = resolveSafeStoragePath(this.rootPath, prefix)

    try {
      await fs.rm(fullPath, { recursive: true, force: true })
    }
    catch (error) {
      if (strict)
        throw error
    }
  }

  async getFile(key: string): Promise<{ buffer: Uint8Array, contentType: string } | null> {
    let fullPath: string

    try {
      fullPath = resolveSafeStoragePath(this.rootPath, key)
    }
    catch {
      return null
    }

    let buffer: Uint8Array

    try {
      const fileBuffer = await fs.readFile(fullPath)
      buffer = new Uint8Array(fileBuffer)
    }
    catch {
      return null
    }

    const lowerKey = key.toLowerCase()
    let contentType = 'application/octet-stream'

    if (lowerKey.endsWith('.png'))
      contentType = 'image/png'
    else if (lowerKey.endsWith('.jpg') || lowerKey.endsWith('.jpeg'))
      contentType = 'image/jpeg'
    else if (lowerKey.endsWith('.webp'))
      contentType = 'image/webp'
    else if (lowerKey.endsWith('.gif'))
      contentType = 'image/gif'
    else if (lowerKey.endsWith('.avif'))
      contentType = 'image/avif'
    else if (lowerKey.endsWith('.json'))
      contentType = 'application/json'
    else if (lowerKey.endsWith('.sqlite'))
      contentType = 'application/vnd.sqlite3'
    else if (lowerKey.endsWith('.epub'))
      contentType = 'application/epub+zip'
    else if (lowerKey.endsWith('.cbz'))
      contentType = 'application/vnd.comicbook+zip'
    else if (lowerKey.endsWith('.cbr'))
      contentType = 'application/vnd.comicbook-rar'
    else if (lowerKey.endsWith('.rar'))
      contentType = 'application/vnd.rar'
    else if (lowerKey.endsWith('.fb2'))
      contentType = 'application/xml'
    else if (lowerKey.endsWith('.docx'))
      contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    else if (lowerKey.endsWith('.txt') || lowerKey.endsWith('.srt') || lowerKey.endsWith('.ass') || lowerKey.endsWith('.ssa'))
      contentType = 'text/plain; charset=utf-8'
    else if (lowerKey.endsWith('.vtt'))
      contentType = 'text/vtt; charset=utf-8'
    else if (lowerKey.endsWith('.md') || lowerKey.endsWith('.markdown'))
      contentType = 'text/markdown; charset=utf-8'
    else if (lowerKey.endsWith('.pdf'))
      contentType = 'application/pdf'
    else if (lowerKey.endsWith('.mobi') || lowerKey.endsWith('.prc'))
      contentType = 'application/x-mobipocket-ebook'
    else if (lowerKey.endsWith('.azw') || lowerKey.endsWith('.azw3'))
      contentType = 'application/vnd.amazon.ebook'

    return { buffer, contentType }
  }

  async listDumpFolders(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix.replace(/\/+$/, '')
    const fullPath = resolveSafeStoragePath(this.rootPath, cleanPrefix)

    try {
      const entries = await fs.readdir(fullPath)
      const results: string[] = []

      for (const entry of entries) {
        const stat = await fs.stat(path.join(fullPath, entry))

        if (stat.isDirectory()) {
          results.push(`${cleanPrefix}/${entry}/`)
        }
      }

      return results
    }
    catch {
      return []
    }
  }

  async listFilesInFolder(prefix: string, options?: { strict?: boolean }): Promise<string[]> {
    const cleanPrefix = prefix.replace(/\/+$/, '')
    const fullPath = resolveSafeStoragePath(this.rootPath, cleanPrefix)
    const results: string[] = []

    const walk = async (currentDir: string, currentKeyPrefix: string) => {
      const entries = await fs.readdir(currentDir)

      for (const entry of entries) {
        const entryFullPath = path.join(currentDir, entry)
        const stat = await fs.lstat(entryFullPath)

        if (stat.isSymbolicLink())
          continue

        const nextKey = `${currentKeyPrefix}/${entry}`

        if (stat.isDirectory()) {
          await walk(entryFullPath, nextKey)
        }
        else if (stat.isFile()) {
          results.push(nextKey)
        }
      }
    }

    try {
      await walk(fullPath, cleanPrefix)

      return results
    }
    catch (error) {
      const fsError = error as NodeJS.ErrnoException & { path?: string }

      if (options?.strict && !(fsError.code === 'ENOENT' && fsError.path === fullPath))
        throw error

      return []
    }
  }
}

class S3StorageAdapter implements IStorageService {
  private s3: S3Service

  constructor(s3: S3Service) {
    this.s3 = s3
  }

  openStream(key: string) {
    return this.s3.openStream(key)
  }

  uploadStream(key: string, stream: StorageStream) {
    return this.s3.uploadStream(key, stream)
  }

  async uploadFile(key: string, buffer: Uint8Array | Buffer | ArrayBuffer, contentType?: string): Promise<string> {
    await this.s3.uploadFile(key, buffer, contentType)

    return key
  }

  async deleteFile(key: string, strict = false): Promise<void> {
    await this.s3.deleteFile(key, strict)
  }

  async deleteFolder(prefix: string, strict = false): Promise<void> {
    await this.s3.deleteFolder(prefix, strict)
  }

  async getFile(key: string): Promise<{ buffer: Uint8Array, contentType: string } | null> {
    return await this.s3.getFile(key)
  }

  async listDumpFolders(prefix: string): Promise<string[]> {
    return await this.s3.listDumpFolders(prefix)
  }

  sizeBytes(prefix = '') {
    return this.s3.sizeBytes(prefix)
  }

  async listFilesInFolder(prefix: string, options?: { strict?: boolean }): Promise<string[]> {
    return await this.s3.listFilesInFolder(prefix, options)
  }
}

/** Media storage — books, covers, avatars (uses S3_* or UPLOADS_PATH). */
export const storageService: IStorageService = UPLOAD_STORAGE === 's3'
  ? new S3StorageAdapter(s3Service)
  : new LocalStorageService(UPLOADS_PATH)

/** Dump storage — database snapshots (uses DUMP_S3_* when DUMP_STORAGE=s3, otherwise DUMPS_PATH outside UPLOADS_PATH). */
function resolveDumpStorage(): IStorageService {
  if (DUMP_STORAGE !== 's3')
    return new LocalStorageService(DUMPS_PATH)

  const config: S3Config = {
    target: 'dump',
    bucket: process.env.DUMP_S3_BUCKET || 'insight-book-dumps',
    region: process.env.DUMP_S3_REGION || 'default',
    endpoint: process.env.DUMP_S3_ENDPOINT,
    accessKey: process.env.DUMP_S3_ACCESS_KEY || (process.env.S3_ACCESS_KEY || ''),
    secretKey: process.env.DUMP_S3_SECRET_KEY || (process.env.S3_SECRET_KEY || ''),
  }

  const dumpS3 = new S3Service(config)

  return new S3StorageAdapter(dumpS3)
}

export const dumpStorageService: IStorageService = resolveDumpStorage()
