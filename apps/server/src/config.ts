import path from 'node:path'
import { z } from 'zod'

const emptyToUndefined = (val: unknown) => (typeof val === 'string' && val.trim() === '' ? undefined : val)

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4444),

  // --- Authentication ---
  AUTH_MODE: z.enum(['single', 'multi']).default('single'),
  AUTH_COOKIE_SAMESITE: z.preprocess(emptyToUndefined, z.enum(['auto', 'lax', 'strict', 'none']).default('auto')),
  JWT_SECRET: z.preprocess(emptyToUndefined, z.string().min(1).default('super-secret-local-key')),
  YANDEX_CLIENT_ID: z.string().default(''),
  YANDEX_CLIENT_SECRET: z.string().default(''),
  UNISENDER_API_KEY: z.string().default(''),
  FRONTEND_URL: z.preprocess(emptyToUndefined, z.string().url().default('http://localhost:5173')),
  ADMIN_FRONTEND_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),

  // --- Storage & DB Paths ---
  DB_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
  CATALOG_DB_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
  UPLOADS_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
  DUMPS_PATH: z.preprocess(emptyToUndefined, z.string().optional()),
  UPLOAD_STORAGE: z.enum(['local', 's3']).default('local'),

  // --- Database Connection URLs ---
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  DATABASE_AUTH_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
  BUNNY_DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  BUNNY_DATABASE_AUTH_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
  CATALOG_DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  CATALOG_DATABASE_AUTH_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),

  // --- Admin ---
  ADMIN_USERNAME: z.preprocess(emptyToUndefined, z.string().default('admin')),
  ADMIN_PASSWORD: z.preprocess(emptyToUndefined, z.string().default('admin')),

  // --- Web Push ---
  VAPID_PUBLIC_KEY: z.string().default(''),
  VAPID_PRIVATE_KEY: z.string().default(''),
  VAPID_SUBJECT: z.preprocess(emptyToUndefined, z.string().default('mailto:admin@insight-book.com')),

  // --- Limits ---
  MAX_DAILY_TOKENS: z.coerce.number().int().positive().default(100_000),
  LLM_LOGS_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),

  // --- Proxy / Network ---
  TRUSTED_PROXIES: z.string().default(''),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  ALLOW_PRIVATE_OUTBOUND_URLS: z.preprocess(val => val === 'true', z.boolean()).default(false),

  // --- Dump Storage (separate from media uploads) ---
  DUMP_STORAGE: z.enum(['local', 's3']).default('local'),
  DUMP_S3_BUCKET: z.preprocess(emptyToUndefined, z.string().optional()),
  DUMP_S3_REGION: z.preprocess(emptyToUndefined, z.string().default('default')),
  DUMP_S3_ENDPOINT: z.preprocess(emptyToUndefined, z.string().optional()),
  DUMP_S3_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  DUMP_S3_SECRET_KEY: z.preprocess(emptyToUndefined, z.string().optional()),

  // --- Observability ---
  SENTRY_DSN: z.preprocess(emptyToUndefined, z.string().url().optional()),
  SENTRY_ENVIRONMENT: z.preprocess(emptyToUndefined, z.string().optional()),
  METRICS_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
  APP_VERSION: z.preprocess(emptyToUndefined, z.string().optional()),

  // --- Extras ---
  CORS_EXTRA_ORIGINS: z.string().default(''),
  DUMP_MEDIA: z.preprocess(val => val === 'true', z.boolean()).default(false),
})

const parsedEnv = envSchema.safeParse(process.env)

if (!parsedEnv.success) {
  console.error('❌ Invalid environment variables:', parsedEnv.error.format())
  throw new Error('Application environment configuration error')
}

const env = parsedEnv.data

const INSECURE_JWT_SECRETS = new Set([
  'super-secret-local-key',
  'super-secret-key',
  'changeme',
  'secret',
])

const INSECURE_ADMIN_PASSWORDS = new Set([
  'admin',
  'password',
  '123456',
  'admin_super_password',
])

if (env.NODE_ENV === 'production' && env.AUTH_MODE === 'multi') {
  if (INSECURE_JWT_SECRETS.has(env.JWT_SECRET) || env.JWT_SECRET.length < 10) {
    throw new Error('JWT_SECRET must be at least 10 characters and non-default in production when AUTH_MODE !== single')
  }

  if (INSECURE_ADMIN_PASSWORDS.has(env.ADMIN_PASSWORD) || env.ADMIN_PASSWORD.length < 10) {
    throw new Error('ADMIN_PASSWORD must be strong (at least 10 characters and non-default) in production when AUTH_MODE !== single')
  }
}

/** --- Dynamic Derived Paths --- */
export const DB_PATH = env.DB_PATH || path.resolve(process.cwd(), 'db', 'insight-book.sqlite')
export const CATALOG_DB_PATH = env.CATALOG_DB_PATH || path.resolve(process.cwd(), 'db', 'catalog.sqlite')
export const UPLOADS_PATH = env.UPLOADS_PATH || path.resolve(process.cwd(), 'uploads')
export const DUMPS_PATH = env.DUMPS_PATH || path.resolve(process.cwd(), 'dumps')
export const BOOKS_PATH = path.join(UPLOADS_PATH, 'books')
export const COVERS_PATH = path.join(UPLOADS_PATH, 'covers')

export const DATABASE_URL = env.DATABASE_URL || `file:${DB_PATH}`
export const CATALOG_DATABASE_URL = env.CATALOG_DATABASE_URL || env.BUNNY_DATABASE_URL || `file:${CATALOG_DB_PATH}`
export const CATALOG_DATABASE_AUTH_TOKEN = env.CATALOG_DATABASE_AUTH_TOKEN || env.BUNNY_DATABASE_AUTH_TOKEN

/** --- Export validated env constants --- */
export const {
  NODE_ENV,
  PORT,
  AUTH_MODE,
  AUTH_COOKIE_SAMESITE,
  JWT_SECRET,
  YANDEX_CLIENT_ID,
  YANDEX_CLIENT_SECRET,
  UNISENDER_API_KEY,
  FRONTEND_URL,
  ADMIN_FRONTEND_URL,
  CORS_EXTRA_ORIGINS,
  UPLOAD_STORAGE,
  DATABASE_AUTH_TOKEN,
  ADMIN_USERNAME,
  ADMIN_PASSWORD,
  VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY,
  VAPID_SUBJECT,
  MAX_DAILY_TOKENS,
  LLM_LOGS_RETENTION_DAYS,
  DUMP_MEDIA,
  DUMP_STORAGE,
  TRUST_PROXY_HOPS,
  ALLOW_PRIVATE_OUTBOUND_URLS,
  SENTRY_DSN,
  SENTRY_ENVIRONMENT,
  METRICS_TOKEN,
  APP_VERSION,
} = env

export const TRUSTED_PROXIES = new Set(env.TRUSTED_PROXIES
  .split(/[\s,]+/)
  .map(ip => ip.trim())
  .filter(Boolean))

// --- Limits & Configs ---
const DEFAULT_MAX_REQUEST_BODY_SIZE_MB = 150
const configuredMaxRequestBodySizeMb = Number.parseInt(process.env.MAX_REQUEST_BODY_SIZE_MB || '', 10)
export const MAX_REQUEST_BODY_SIZE_MB = configuredMaxRequestBodySizeMb > 0 && configuredMaxRequestBodySizeMb <= 512
  ? configuredMaxRequestBodySizeMb
  : DEFAULT_MAX_REQUEST_BODY_SIZE_MB
export const MAX_REQUEST_BODY_SIZE = MAX_REQUEST_BODY_SIZE_MB * 1024 * 1024

export const PAGE_SIZE_CHARS = 1500

// --- CORS Configuration ---
const EXTRA_CORS_ORIGINS = env.CORS_EXTRA_ORIGINS
  .split(/[\s,]+/)
  .map(o => o.trim())
  .filter(Boolean)

const DEV_ORIGINS = env.NODE_ENV === 'production'
  ? []
  : [
      'http://localhost:5173',
      'http://localhost:5174',
      'http://localhost:3334',
      'http://localhost:3335',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174',
      'http://127.0.0.1:3334',
      'http://127.0.0.1:3335',
    ]

export const ALLOWED_ORIGINS = new Set([
  FRONTEND_URL,
  ...(env.ADMIN_FRONTEND_URL ? [env.ADMIN_FRONTEND_URL] : []),
  ...DEV_ORIGINS,
  'http://tauri.localhost', // Tauri Android
  'https://tauri.localhost', // Tauri iOS/macOS
  'tauri://localhost', // Tauri Windows/Linux
  'https://insight-book.b-cdn.net', // Bunny CDN web client
  ...EXTRA_CORS_ORIGINS,
])

const ALLOWED_REQUEST_HEADERS_LIST = [
  'Content-Type',
  'Authorization',
  'Accept',
  'Cache-Control',
  'Pragma',
  'Expires',
  'If-None-Match',
  'If-Modified-Since',
  'X-Custom-Llm-Url',
  'X-Custom-Llm-Key',
  'X-Custom-Llm-Model',
  'X-OAuth-Poll-Secret',
  'X-Auth-Transport',
  'traceparent',
  'tracestate',
  'baggage',
  'sentry-trace',
  'X-Requested-With',
  'X-App-Language',
  'Idempotency-Key',
]

const ALLOWED_REQUEST_HEADERS_LOWER = new Set(ALLOWED_REQUEST_HEADERS_LIST.map(h => h.toLowerCase()))

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin)
    return false

  return ALLOWED_ORIGINS.has(origin)
}

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': FRONTEND_URL,
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, HEAD, OPTIONS, DELETE',
  // Previously released clients may still send trace propagation headers.
  'Access-Control-Allow-Headers': ALLOWED_REQUEST_HEADERS_LIST.join(', '),
  'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length',
  'Access-Control-Max-Age': '86400',
}

/** CORS headers with Allow-Origin resolved against the request origin. */
export function corsHeadersFor(origin: string | null, requestHeaders?: string | null): Record<string, string> {
  const originAllowed = Boolean(origin && isAllowedOrigin(origin))
  const allowOrigin = originAllowed && origin ? origin : FRONTEND_URL

  const headers: Record<string, string> = {
    ...CORS_HEADERS,
    'Access-Control-Allow-Origin': allowOrigin,
    'Vary': 'Origin',
  }

  if (originAllowed) {
    headers['Access-Control-Allow-Credentials'] = 'true'
  }

  if (requestHeaders) {
    const safeRequested = requestHeaders
      .split(',')
      .map(h => h.trim())
      .filter(h => h && ALLOWED_REQUEST_HEADERS_LOWER.has(h.toLowerCase()))

    if (safeRequested.length > 0) {
      headers['Access-Control-Allow-Headers'] = safeRequested.join(', ')
    }
  }

  return headers
}
