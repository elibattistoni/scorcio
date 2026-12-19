// Host check and security headers for proxy.ts. Plain module (no request APIs) so it can be unit tested.
import { createHash, randomBytes } from "node:crypto"
import { SIDEBAR_SCRIPT } from "@/lib/sidebar"
import { THEME_SCRIPT } from "@/lib/theme"

/**
 * The only Host headers the server answers. Same port as the dev and start scripts in package.json.
 * Anything else (e.g. a DNS rebinding page whose domain now points at 127.0.0.1) gets a 403.
 */
export const ALLOWED_HOSTS: readonly string[] = ["127.0.0.1:4310", "localhost:4310"]

export function isAllowedHost(host: string | null | undefined): boolean {
  return typeof host === "string" && ALLOWED_HOSTS.includes(host.toLowerCase())
}

const scriptHash = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`

/** CSP sources for the inline scripts in the root layout. Their text is a constant, so their hashes are too. */
export const THEME_SCRIPT_HASH = scriptHash(THEME_SCRIPT)
export const SIDEBAR_SCRIPT_HASH = scriptHash(SIDEBAR_SCRIPT)

/** A fresh, unguessable nonce for each request (128 bits). */
export function createNonce(): string {
  return randomBytes(16).toString("base64")
}

/**
 * Content-Security-Policy for app pages. Next.js reads the nonce from this header (set on the request
 * by proxy.ts) and adds it to its own scripts; pages must render per request for that.
 * Development adds what `next dev` needs: eval for React's error stacks, inline styles for HMR, and
 * the HMR websocket.
 */
export function buildCsp(nonce: string, dev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${THEME_SCRIPT_HASH} ${SIDEBAR_SCRIPT_HASH}${dev ? " 'unsafe-eval'" : ""}`,
    // A nonce turns 'unsafe-inline' off, so dev uses 'unsafe-inline' alone for the styles HMR injects.
    // No style-src-attr: it falls back to style-src, and a nonce can't cover a style attribute, so
    // production blocks them all. Style with classes or SVG attributes (ESLint forbids the style prop).
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    `connect-src 'self'${dev ? ` ${ALLOWED_HOSTS.map(h => `ws://${h}`).join(" ")}` : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  return directives.join("; ")
}

/** Headers sent on every response, including the 403 for a foreign Host. */
export const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // Older browsers ignore frame-ancestors; this says the same thing to them.
  "X-Frame-Options": "DENY",
}

/** CSP for the 403 body: plain text, nothing to load or run. */
export const REJECTED_CSP = "default-src 'none'; frame-ancestors 'none'"

// Both proxy and route enforce this boundary. Next keeps the proxy's response headers.
export function isPreviewRequest(request: Request) {
  return (
    request.method === "GET" &&
    isAllowedHost(request.headers.get("host")) &&
    request.headers.get("sec-fetch-site") === "same-origin" &&
    request.headers.get("sec-fetch-dest") === "iframe" &&
    /^\/api\/docs\/[a-f0-9]{32}\/embeds\/[a-f0-9]{32}$/.test(new URL(request.url).pathname)
  )
}

// Only the frame response may be embedded. Enforce the sandbox in the response too.
export const PREVIEW_HEADERS = {
  ...STATIC_SECURITY_HEADERS,

  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": [
    "sandbox",
    "default-src 'none'",
    "script-src 'none'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
  ].join("; "),
}
