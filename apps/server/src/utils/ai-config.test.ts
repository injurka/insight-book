import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, spyOn } from 'bun:test'
import { getAiConfig, invalidateAiConfigCache } from './ai-config'

it('caches ai-config.json in memory and reloads when invalidated after file update', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ai-config-test-'))
  const cfgPath = path.join(tmpDir, 'ai-config.json')
  const now = Date.now()
  const clock = spyOn(Date, 'now').mockReturnValue(now)

  try {
    writeFileSync(cfgPath, JSON.stringify({ llm: { model: 'model-v1' } }))
    invalidateAiConfigCache()
    expect(getAiConfig(cfgPath).llm.model).toBe('model-v1')

    // Immediate update within 5s stat window returns cached value
    writeFileSync(cfgPath, JSON.stringify({ llm: { model: 'model-v2' } }))
    const future = new Date(now + 10_000)
    utimesSync(cfgPath, future, future)
    expect(getAiConfig(cfgPath).llm.model).toBe('model-v1')

    // After invalidation, picks up updated file
    invalidateAiConfigCache()
    expect(getAiConfig(cfgPath).llm.model).toBe('model-v2')
  }
  finally {
    clock.mockRestore()
    invalidateAiConfigCache()
    rmSync(tmpDir, { recursive: true, force: true })
  }
})
