import { enqueueProductEvent } from '~/01.shared/services/product-events.service'

export function useTracking() {
  function trackEvent(eventName: string, eventData?: Record<string, unknown>) {
    enqueueProductEvent(eventName, eventData)
  }

  function trackPageview(url: string, title?: string) {
    trackEvent('page_view', { url, title: title ?? (typeof document === 'undefined' ? '' : document.title) })
  }

  return { trackEvent, trackPageview }
}
