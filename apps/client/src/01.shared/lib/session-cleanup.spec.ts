import { describe, expect, it, vi } from 'vitest'
import { registerSessionCleanup, runSessionCleanup } from './session-cleanup'

describe('session-cleanup', () => {
  it('runs all registered handlers and unregisters cleanly', async () => {
    const first = vi.fn()
    const second = vi.fn(async () => {})
    const unregisterFirst = registerSessionCleanup(first)
    const unregisterSecond = registerSessionCleanup(second)

    await runSessionCleanup()

    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()

    unregisterFirst()
    await runSessionCleanup()

    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledTimes(2)

    unregisterSecond()
  })

  it('isolates handler errors so remaining cleanup handlers still execute', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = vi.fn(() => {
      throw new Error('store teardown failed')
    })
    const survivor = vi.fn()

    const unregBroken = registerSessionCleanup(broken)
    const unregSurvivor = registerSessionCleanup(survivor)

    await expect(runSessionCleanup()).resolves.toBeUndefined()
    expect(broken).toHaveBeenCalledOnce()
    expect(survivor).toHaveBeenCalledOnce()
    expect(warnSpy).toHaveBeenCalled()

    unregBroken()
    unregSurvivor()
    warnSpy.mockRestore()
  })
})
