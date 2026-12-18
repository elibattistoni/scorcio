import "server-only"
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"

const kinds = ["request", "paused", "cancelled", "cache-hit", "shared", "cooldown"] as const
const categories = ["query", "page", "property", "blocks", "comments", "other", "workspace", "doc-body"] as const
const retries = ["sdk", "token-renewal"] as const
const failures = ["network", "aborted", "timeout"] as const
const reasons = [
  "public_api_request_rate_limit",
  "public_api_space_request_rate_limit",
  "public_api_endpoint_rate_limit",
  "mcp_tool_rate_limit",
  "collection_router_too_many_requests",
  "collection_router_upstream_429",
  "public_api_request_blocked",
  "other",
] as const

type Category = (typeof categories)[number]
type RateLimitReason = (typeof reasons)[number]
export interface DiagnosticEvent {
  kind: (typeof kinds)[number]
  category: Category
  retry?: (typeof retries)[number]
  status?: number
  reason?: RateLimitReason
  requestedWaitMs?: number
  failure?: (typeof failures)[number]
}
type Entry = DiagnosticEvent & { at: number }
export type RecordDiagnostic = (event: DiagnosticEvent) => void

/** Classify the endpoint while the URL is in memory. Never retain a URL or any part of an ID. */
export function requestCategory(input: RequestInfo | URL): Category {
  try {
    const path = new URL(input instanceof Request ? input.url : input).pathname
    if (/^\/v1\/data_sources\/[^/]+\/query$/.test(path)) return "query"
    if (/^\/v1\/pages\/[^/]+\/properties\/[^/]+$/.test(path)) return "property"
    if (/^\/v1\/pages\/[^/]+$/.test(path)) return "page"
    if (/^\/v1\/blocks\/[^/]+\/children$/.test(path)) return "blocks"
    if (path === "/v1/comments") return "comments"
  } catch {
    // Unknown request shape: keep only the generic category.
  }
  return "other"
}

export async function rateLimitDetails(
  response: Response,
): Promise<Pick<DiagnosticEvent, "reason" | "requestedWaitMs">> {
  if (response.status !== 429 && response.status !== 529) return {}
  const waitInMs = (raw: unknown) => {
    const wait = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) * 1000 : NaN
    return Number.isSafeInteger(wait) ? wait : undefined
  }
  let requestedWaitMs = waitInMs(response.headers.get("retry-after"))
  let reason: RateLimitReason | undefined
  if (response.status === 429 || requestedWaitMs === undefined) {
    try {
      const body = await response.clone().json()
      const value: unknown = body?.additional_data?.rate_limit_reason
      if (response.status === 429 && typeof value === "string") reason = reasons.find(r => r === value) ?? "other"
      requestedWaitMs ??= waitInMs(body?.additional_data?.retry_after)
    } catch {
      // The SDK still reads the original response and handles any body error itself.
    }
  }
  return { reason, requestedWaitMs }
}

// Project every record onto the allowlist, including when reading an existing file.
function entryOf(value: unknown): Entry | undefined {
  if (!value || typeof value !== "object") return
  const e = value as Entry
  if (!kinds.includes(e.kind) || !categories.includes(e.category) || !Number.isSafeInteger(e.at) || e.at < 0) return
  return {
    at: e.at,
    kind: e.kind,
    category: e.category,
    retry: e.retry && retries.includes(e.retry) ? e.retry : undefined,
    status:
      typeof e.status === "number" && Number.isInteger(e.status) && e.status >= 100 && e.status <= 599
        ? e.status
        : undefined,
    reason: e.reason && reasons.includes(e.reason) ? e.reason : undefined,
    requestedWaitMs:
      typeof e.requestedWaitMs === "number" && Number.isSafeInteger(e.requestedWaitMs) && e.requestedWaitMs >= 0
        ? e.requestedWaitMs
        : undefined,
    failure: e.failure && failures.includes(e.failure) ? e.failure : undefined,
  }
}

export const MAX_LOG_BYTES = 512 * 1024

// Next sets PORT to the listening port before loading the request handlers. Keep the desktop
// history at its original path and isolate any server on an alternate port.
export function diagnosticsDirectory(port: string | undefined, override: string | undefined) {
  const dir = join(homedir(), "Library", "Logs", "scorcio", "notion-diagnostics")
  if (override) return override
  return port && /^\d{1,5}$/.test(port) && port !== "4310" ? `${dir}-${port}` : dir
}

/** Two private JSON-lines files, rotated by size. This directory is separate from server.log. */
export function createDiagnosticsStore(dir: string, maxBytes = MAX_LOG_BYTES, now = Date.now) {
  const current = join(dir, "current.jsonl")
  const previous = join(dir, "previous.jsonl")
  function ensureDirectory() {
    if (!isAbsolute(dir)) throw new Error("Diagnostics directory must be absolute")
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const info = lstatSync(dir)
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
      throw new Error("Unsafe diagnostics directory")
    }
  }
  function openPrivate(path: string, flags: number) {
    const fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
    try {
      const info = fstatSync(fd)
      if (!info.isFile() || info.uid !== process.getuid?.() || info.nlink !== 1 || (info.mode & 0o077) !== 0) {
        throw new Error("Unsafe diagnostics file")
      }
      return fd
    } catch (error) {
      closeSync(fd)
      throw error
    }
  }
  function readFile(path: string): Entry[] {
    let fd: number
    try {
      fd = openPrivate(path, constants.O_RDONLY)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    try {
      const buffer = Buffer.alloc(maxBytes)
      const length = readSync(fd, buffer, 0, buffer.length, 0)
      return buffer
        .subarray(0, length)
        .toString("utf8")
        .split("\n")
        .filter(Boolean)
        .flatMap(line => {
          try {
            const entry = entryOf(JSON.parse(line))
            return entry ? [entry] : []
          } catch {
            return [] // a process stopped partway through writing its last line
          }
        })
    } finally {
      closeSync(fd)
    }
  }
  return {
    append(event: DiagnosticEvent) {
      const entry = entryOf({ ...event, at: now() })
      if (!entry) return
      // The leading newline separates a partial final line left by an interrupted write.
      const line = "\n" + JSON.stringify(entry) + "\n"
      const bytes = Buffer.byteLength(line)
      if (bytes > maxBytes) return
      ensureDirectory()
      const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND
      let fd = openPrivate(current, flags)
      try {
        if (fstatSync(fd).size + bytes > maxBytes) {
          closeSync(fd)
          fd = -1
          renameSync(current, previous)
          fd = openPrivate(current, flags)
        }
        writeFileSync(fd, line)
      } finally {
        if (fd !== -1) closeSync(fd)
      }
    },
    read(since = 0) {
      ensureDirectory()
      const retained = [...readFile(previous), ...readFile(current)]
      const entries = retained.filter(e => e.at >= since)
      const counts: Record<string, number> = {
        request: 0,
        "request-retry": 0,
        paused: 0,
        "local-retry": 0,
        cancelled: 0,
        "cache-hit": 0,
        shared: 0,
        cooldown: 0,
      }
      const byStatus: Record<string, number> = {}
      const byCategory: Record<string, number> = {}
      function increment(target: Record<string, number>, key: string) {
        target[key] = (target[key] ?? 0) + 1
      }
      for (const e of entries) {
        increment(counts, e.kind)
        if (e.retry) increment(counts, e.kind === "request" ? "request-retry" : "local-retry")
        if (e.kind === "request") {
          increment(byCategory, e.category)
          increment(byStatus, String(e.status ?? e.failure ?? "unknown"))
        }
      }
      return { oldestRetainedAt: retained[0]?.at ?? null, counts, byCategory, byStatus, entries }
    },
  }
}

const store = createDiagnosticsStore(diagnosticsDirectory(process.env.PORT, process.env.SCORCIO_DIAGNOSTICS_DIR))
let warned = false
export const recordDiagnostic: RecordDiagnostic = event => {
  if (process.env.NODE_ENV === "test") return
  try {
    store.append(event)
  } catch {
    // Diagnostics must never turn a valid Notion response into a failed dashboard request.
    if (!warned) console.warn("[notion-diagnostics] Could not write local diagnostics.")
    warned = true
  }
}
export const readDiagnostics = (since: number) => store.read(since)
