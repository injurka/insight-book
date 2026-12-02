/// <reference types="@types/bun" />
/// <reference types="bun-types" />

declare global {
  interface Request {
    params: Record<string, string>
  }
}

export { }
