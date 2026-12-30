import { expect, it } from 'bun:test'
import { AdminCreateUserRequestSchema, AdminUserDetailSchema, AdminUserRowSchema, TopEngagedUserSchema } from './admin'

it('keeps legacy blank tier IDs readable in user lists, profiles and analytics without allowing new ones', () => {
  for (const { shape } of [AdminUserRowSchema, AdminUserDetailSchema, TopEngagedUserSchema]) {
    expect(shape.subscriptionTier.parse('  ')).toBe('free')
    expect(shape.subscriptionTier.parse('family')).toBe('family')
  }

  expect(AdminCreateUserRequestSchema.shape.subscriptionTier.safeParse('').success).toBe(false)
})
