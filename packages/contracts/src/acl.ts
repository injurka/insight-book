import { z } from 'zod'

/**
 * Anti-Corruption Layer wrapper shared by client and admin apps.
 * Validates and normalizes untrusted API/offline payloads against a Zod v4 contract.
 */
export function applyAcl<T>(schema: z.ZodType<T>, data: unknown, context: string): T {
  const result = schema.safeParse(data)

  if (result.success)
    return result.data

  const details = z.treeifyError(result.error)
  console.error(`[ACL Error] Contract mismatch in ${context}:`, details)

  throw new Error(`[ACL Error] Contract mismatch in ${context}`)
}
