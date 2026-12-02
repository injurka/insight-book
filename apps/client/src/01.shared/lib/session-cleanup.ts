type SessionCleanupHandler = () => void | Promise<void>

const sessionCleanupHandlers = new Set<SessionCleanupHandler>()

/**
 * Registers a cleanup handler executed on logout, session expiration, or
 * account switch so feature stores and caches never retain data from the
 * previous user in RAM.
 */
export function registerSessionCleanup(handler: SessionCleanupHandler): () => void {
  sessionCleanupHandlers.add(handler)

  return () => {
    sessionCleanupHandlers.delete(handler)
  }
}

export async function runSessionCleanup(): Promise<void> {
  const tasks = [...sessionCleanupHandlers].map(async (handler) => {
    try {
      await handler()
    }
    catch (err) {
      console.warn('[SessionCleanup] Handler failed:', err)
    }
  })

  await Promise.all(tasks)
}
