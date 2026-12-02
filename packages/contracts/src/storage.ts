import { z } from 'zod'

export const StorageEstimateSchema = z.object({
  usage: z.number().default(0),
  quota: z.number().default(0),
})

export type StorageEstimateDomain = z.infer<typeof StorageEstimateSchema>
