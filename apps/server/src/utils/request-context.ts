const requestIds = new WeakMap<Request, string>()

const SAFE_REQUEST_ID_RE = /^[\w.-]{8,64}$/

export function resolveRequestId(req: Request): string {
  const existing = requestIds.get(req)

  if (existing)
    return existing

  const incoming = req.headers.get('x-request-id')?.trim()
  const requestId = incoming && SAFE_REQUEST_ID_RE.test(incoming)
    ? incoming
    : crypto.randomUUID()

  requestIds.set(req, requestId)

  return requestId
}

export function getRequestId(req?: Request): string | undefined {
  return req ? requestIds.get(req) : undefined
}
