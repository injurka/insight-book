import type { IStorageService } from './storage.service'
import { z } from 'zod'

export const dumpManifestName = 'manifest.json'
export const mainDumpDatabase = 'db/insight-book.sqlite'
export const catalogDumpDatabase = 'db/catalog.sqlite'

export function isDumpFile(key: string): boolean {
  if (key === mainDumpDatabase || key === catalogDumpDatabase)
    return true

  return /^uploads\/(?:books|covers|avatars|plugins)\/.+/.test(key)
    && !key.includes('\\')
    && !key.includes('\0')
    && key.split('/').every(part => part && part !== '.' && part !== '..')
}

const dumpManifestSchema = z.object({
  version: z.literal(1),
  databases: z.object({
    main: z.enum(['snapshot', 'external']),
    catalog: z.enum(['snapshot', 'external']),
  }).optional(),
  files: z.array(z.string().refine(isDumpFile)).min(1).refine(files => new Set(files).size === files.length),
})

export function isVersionedDumpPrefix(prefix: string): boolean {
  return /-v1-[\da-f-]{36}\/?$/i.test(prefix)
}

export async function readDumpManifest(storage: IStorageService, prefix: string): Promise<string[] | null> {
  const file = await storage.getFile(`${prefix.replace(/\/$/, '')}/${dumpManifestName}`)

  if (!file)
    return null

  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(file.buffer))

    const manifest = dumpManifestSchema.safeParse(parsed).data

    if (!manifest)
      return null

    const { databases, files } = manifest

    if (databases && ((databases.main === 'snapshot') !== files.includes(mainDumpDatabase)
      || (databases.catalog === 'snapshot') !== files.includes(catalogDumpDatabase))) {
      return null
    }

    return files
  }
  catch {
    return null
  }
}
