/** Notion answered 401 (e.g. the token was replaced in the Keychain). */
export const isUnauthorized = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "unauthorized"

/** How long to wait after a 429 when Notion sends no usable Retry-After. */
export const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000

/**
 * The longest wait a Retry-After can ask for: a malformed or huge header (e.g. "1e308") must not stop
 * every Notion request until the server restarts.
 */
export const MAX_RATE_LIMIT_WAIT_MS = 5 * 60_000

/**
 * Notion answered 429 (rate_limited) or 529 (service_overload): how long it asks to wait, in ms. Retry-After counts only as whole
 * seconds ("0" is no wait), capped at MAX_RATE_LIMIT_WAIT_MS; without one, or in another form (a date,
 * a fraction), DEFAULT_RATE_LIMIT_WAIT_MS for 429. For a 529 without a usable Retry-After, the SDK
 * applies its normal backoff, so return null (as for errors that do not ask for a pause).
 */
export function rateLimitWaitMs(e: unknown): number | null {
  if (typeof e !== "object" || e === null) return null
  const code = (e as { code?: unknown }).code
  if (code !== "rate_limited" && code !== "service_overload") return null
  const headers = (e as { headers?: unknown }).headers
  // Headers (or anything with get(), as the SDK accepts), or a plain object.
  const raw =
    typeof (headers as { get?: unknown } | null)?.get === "function"
      ? (headers as { get: (name: string) => unknown }).get("retry-after")
      : headers && typeof headers === "object"
        ? (headers as Record<string, unknown>)["retry-after"]
        : undefined
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
    return code === "rate_limited" ? DEFAULT_RATE_LIMIT_WAIT_MS : null
  }
  return Math.min(Number(raw.trim()) * 1000, MAX_RATE_LIMIT_WAIT_MS)
}
