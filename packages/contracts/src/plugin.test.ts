import { expect, it } from 'bun:test'
import { UserPluginRecordSchema } from './plugin'

it('requires a plugin identity and an explicit enabled flag before activating remote code', () => {
  const record = { userId: 7, pluginId: 'demo', manifestUrl: '/demo.json' }
  expect(UserPluginRecordSchema.parse({ ...record, isEnabled: true }).isEnabled).toBe(true)
  expect(UserPluginRecordSchema.parse({ ...record, isEnabled: 'true' }).isEnabled).toBe(false)
  expect(UserPluginRecordSchema.parse(record).isEnabled).toBe(false)
  expect(UserPluginRecordSchema.safeParse({ ...record, pluginId: '', isEnabled: true }).success).toBe(false)
  expect(UserPluginRecordSchema.safeParse({ ...record, manifestUrl: '', isEnabled: true }).success).toBe(false)
})
