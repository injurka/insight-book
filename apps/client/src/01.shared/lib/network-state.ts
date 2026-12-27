type ForcedOfflineReader = () => boolean

let forcedOfflineReader: ForcedOfflineReader = () => false

/**
 * Registers the active forced-offline state reader (owned by `useNetworkStore`)
 * so repositories and outbox sync respect manual offline mode without circular imports.
 */
export function registerForcedOfflineReader(reader: ForcedOfflineReader) {
  forcedOfflineReader = reader

  return () => {
    if (forcedOfflineReader === reader)
      resetForcedOfflineReader()
  }
}

export function resetForcedOfflineReader(): void {
  forcedOfflineReader = () => false
}

export function isForcedOffline(): boolean {
  return forcedOfflineReader()
}

export function isEffectivelyOffline(): boolean {
  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false

  return navigatorOffline || isForcedOffline()
}
