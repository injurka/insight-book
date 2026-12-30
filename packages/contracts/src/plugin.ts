import { z } from 'zod'

export const UserPluginRecordSchema = z.object({
  userId: z.number(),
  pluginId: z.string().trim().min(1),
  manifestUrl: z.string().trim().min(1),
  settings: z.string().nullable().default(null),
  isEnabled: z.boolean().catch(false),
  createdAt: z.string().optional(),
})

export const CatalogPluginRecordSchema = z.object({
  id: z.string(),
  name: z.string().default(''),
  version: z.string().default(''),
  description: z.string().nullable().default(null),
  icon: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  sourceUrl: z.string().nullable().default(null),
  manifestUrl: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']).catch('pending'),
  uploadedBy: z.number().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const PendingPluginSchema = z.object({
  id: z.string(),
  name: z.string().default(''),
  version: z.string().default(''),
  description: z.string().nullable().default(null),
  author: z.string().nullable().default(null),
  sourceUrl: z.string().nullable().default(null),
  manifestUrl: z.string(),
  uploadedBy: z.number().nullable().default(null),
  createdAt: z.string(),
})

export type UserPluginRecordDomain = z.infer<typeof UserPluginRecordSchema>
export type CatalogPluginRecordDomain = z.infer<typeof CatalogPluginRecordSchema>
export type PendingPluginDomain = z.infer<typeof PendingPluginSchema>
