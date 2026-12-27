import { enqueueProductEvent } from '~/00.infrastructure/telemetry/product-events.service'

export function useTracking() {
  function trackEvent(eventName: string, eventData?: Record<string, unknown>) {
    enqueueProductEvent(eventName, eventData)
  }

  function trackPageview(url: string, title?: string) {
    trackEvent('page_view', { url, title: title ?? (typeof document === 'undefined' ? '' : document.title) })
  }

  return { trackEvent, trackPageview }
}
