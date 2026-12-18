import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"
import { Client } from "@notionhq/client"
import { rateLimitDetails, recordDiagnostic, requestCategory, type RecordDiagnostic } from "./diagnostics.local"
import { isUnauthorized, MAX_RATE_LIMIT_WAIT_MS, rateLimitWaitMs } from "./errors"
import { currentReadSignal } from "./read-signal"
import { readNotionToken, resetTokenCache } from "./token"

// Pinned API version: the R0.0 API test ran against it.
export const NOTION_VERSION = "2026-03-11"

// Dashboard-sized limits, so a page answers promptly when Notion is slow or down
// (SDK defaults: 60 s per request, 2 retries waiting up to 60 s each).
export const REQUEST_TIMEOUT_MS = 10_000
export const CLIENT_OPTIONS = {
  timeoutMs: REQUEST_TIMEOUT_MS,
  retry: { maxRetries: 1, maxRetryDelayMs: 5_000 },
} as const

/**
 * Notion's rate limit, for every request this server sends (workspace checks, task pages, relation
 * reads, the SDK's own retries, calls already queued by the pacer): after a 429 or 529, nothing goes to Notion
 * until its Retry-After is over. Measured on a monotonic clock.
 */
export function createRateLimitPause(clock: () => number = () => performance.now()) {
  let until = -Infinity
  let status: 429 | 529 = 429
  return {
    /** ms left before Notion may be asked again (0 when it may). */
    remainingMs: () => Math.max(0, until - clock()),
    status: () => status,
    /** Wait as long as Notion asks (rateLimitWaitMs), counted from now. */
    record(headers: Headers, responseStatus: 429 | 529 = 429, bodyWaitMs?: number): boolean {
      const waitMs =
        rateLimitWaitMs({ code: responseStatus === 429 ? "rate_limited" : "service_overload", headers }) ?? bodyWaitMs
      if (waitMs === undefined) return false
      const next = clock() + Math.min(waitMs, MAX_RATE_LIMIT_WAIT_MS)
      if (next >= until) {
        until = next
        status = responseStatus
      }
      return true
    },
  }
}

const notionPause = createRateLimitPause()

/**
 * A response answered here, without asking Notion, while the pause runs: the SDK sees the same error
 * code and the seconds left, so its retry, the workspace cooldown and the error messages work as before.
 */
function pausedResponse(remainingMs: number, status: 429 | 529): Response {
  const body = {
    object: "error",
    status,
    code: status === 429 ? "rate_limited" : "service_overload",
    message: "Paused: Notion asked to wait before the next request.",
  }
  return Response.json(body, { status, headers: { "retry-after": String(Math.ceil(remainingMs / 1000)) } })
}

const renewedRead = new AsyncLocalStorage<boolean>()

/**
 * A fetch whose deadline also covers reading the response body. (The SDK's timeoutMs only covers
 * waiting for the response headers; the body is read afterwards without a limit.) Inside
 * withReadSignal (read-signal.ts) the request also stops when that signal aborts. After a 429 or 529 it
 * sends nothing until Notion's Retry-After is over (createRateLimitPause).
 */
export function fetchWithDeadline(
  ms: number,
  pause = notionPause,
  record: RecordDiagnostic = recordDiagnostic,
): typeof fetch {
  // SDK 5.31.1 creates a new headers object per logical request and reuses it on every retry.
  // Weak keys distinguish concurrent identical URLs without retaining headers or request IDs.
  const seen = new WeakSet<object>()
  return async (input, init) => {
    const category = requestCategory(input)
    const headers = init?.headers
    const isRetry = headers !== undefined && seen.has(headers)
    if (headers !== undefined) seen.add(headers)
    const retry = isRetry ? "sdk" : renewedRead.getStore() ? "token-renewal" : undefined
    const signals = [AbortSignal.timeout(ms), init?.signal, currentReadSignal()].filter(s => s != null)
    const signal = AbortSignal.any(signals)
    // A read already cancelled fails as cancelled, also during the pause: a local 429 would send the
    // SDK into its retry path and report throttling for a request nobody waits for.
    if (signal.aborted) {
      record({ kind: "cancelled", category, retry })
      signal.throwIfAborted()
    }
    const remaining = pause.remainingMs()
    if (remaining > 0) {
      const status = pause.status()
      record({ kind: "paused", category, retry, status, requestedWaitMs: Math.ceil(remaining / 1000) * 1000 })
      return pausedResponse(remaining, status)
    }
    let response: Response
    try {
      response = await fetch(input, { ...init, signal })
    } catch (error) {
      const failure = signal.aborted ? (signal.reason?.name === "TimeoutError" ? "timeout" : "aborted") : "network"
      record({ kind: "request", category, retry, failure })
      throw error
    }
    const recordedWait =
      (response.status === 429 || response.status === 529) && pause.record(response.headers, response.status)
    const details = await rateLimitDetails(response)
    // Notion also repeats Retry-After in the error body. If the header is unavailable for a 529,
    // use that wait when present; otherwise the SDK handles its own backoff.
    if (response.status === 529 && !recordedWait && details.requestedWaitMs !== undefined) {
      pause.record(response.headers, 529, details.requestedWaitMs)
    }
    record({ kind: "request", category, retry, status: response.status, ...details })
    return response
  }
}

let current: Promise<Client> | undefined

export function getNotion(): Promise<Client> {
  if (!current) {
    const created = readNotionToken().then(
      auth =>
        new Client({
          auth,
          notionVersion: NOTION_VERSION,
          ...CLIENT_OPTIONS,
          fetch: fetchWithDeadline(REQUEST_TIMEOUT_MS),
        }),
    )
    current = created
    created.catch(() => {
      if (current === created) current = undefined // try again next time (e.g. after the token was stored)
    })
  }
  return current
}

let generation = 0

/** Goes up each time resetNotion renews the token: data read before may come from another token. */
export const notionTokenGeneration = () => generation

/** Forgets the cached client and token, so the next request reads the Keychain again. */
export function resetNotion() {
  current = undefined
  generation++
  resetTokenCache()
}

/**
 * Runs a READ against Notion. If Notion answers 401 (e.g. the token was replaced in the Keychain),
 * it forgets the cached token, reads the Keychain again and retries once. Only for reads:
 * a write must never be retried blindly.
 *
 * Parallel reads share one renewal: only the first 401 from the current client resets the caches;
 * a late 401 from an older client reuses the client that is already renewed.
 */
export async function readWithNotion<T>(read: (notion: Client) => Promise<T>): Promise<T> {
  const used = getNotion()
  try {
    return await read(await used)
  } catch (e) {
    if (!isUnauthorized(e)) throw e
    if (current === used) resetNotion()
    // Every request in the replayed logical read is tagged, including any page that was not
    // reached before the 401.
    return renewedRead.run(true, async () => read(await getNotion()))
  }
}
