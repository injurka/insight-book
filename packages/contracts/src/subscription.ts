import { z } from 'zod'

export const SubscriptionTierIdSchema = z.string().trim().min(1)
export type SubscriptionTierId = z.infer<typeof SubscriptionTierIdSchema>

export const SubscriptionTierSchema = z.object({
  id: SubscriptionTierIdSchema,
  icon: z.string().default('mdi:star'),
  badge: z.string().default(''),
  name: z.string().default(''),
  price: z.number().default(0),
  dailyTokenLimit: z.number().nullable().default(null),
  dailyBookLimit: z.number().nullable().default(null),
  description: z.string().default(''),
  features: z.array(z.string()).default([]),
  isPopular: z.boolean().default(false),
  gradient: z.string().default(''),
  accentColor: z.string().default('#94a3b8'),
})

export const AdminSubscriptionTierSchema = z.object({
  id: SubscriptionTierIdSchema,
  sortOrder: z.number().default(0),
  icon: z.string().default('mdi:star'),
  price: z.number().default(0),
  dailyTokenLimit: z.number().nullable().default(null),
  dailyBookLimit: z.number().nullable().default(null),
  isPopular: z.boolean().default(false),
  gradient: z.string().default(''),
  accentColor: z.string().default('#94a3b8'),
  badgeEn: z.string().default(''),
  badgeRu: z.string().default(''),
  badgeZh: z.string().default(''),
  nameEn: z.string().default(''),
  nameRu: z.string().default(''),
  nameZh: z.string().default(''),
  descriptionEn: z.string().default(''),
  descriptionRu: z.string().default(''),
  descriptionZh: z.string().default(''),
  featuresEn: z.array(z.string()).default([]),
  featuresRu: z.array(z.string()).default([]),
  featuresZh: z.array(z.string()).default([]),
})

export const AdminSubscriptionTierInputSchema = AdminSubscriptionTierSchema.partial()

export type SubscriptionTierDomain = z.infer<typeof SubscriptionTierSchema>
export type AdminSubscriptionTier = z.infer<typeof AdminSubscriptionTierSchema>
export type AdminSubscriptionTierInput = z.infer<typeof AdminSubscriptionTierInputSchema>
