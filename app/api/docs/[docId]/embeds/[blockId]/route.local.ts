import { loadDocHtml } from "@/lib/notion/doc-html.local"
import { isPreviewRequest, PREVIEW_HEADERS, STATIC_SECURITY_HEADERS, REJECTED_CSP } from "@/lib/security"

export const dynamic = "force-dynamic"

const headers = {
  ...STATIC_SECURITY_HEADERS,
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-DNS-Prefetch-Control": "off",
}

export async function GET(request: Request, { params }: { params: Promise<{ docId: string; blockId: string }> }) {
  if (!isPreviewRequest(request)) {
    return new Response(null, { status: 403, headers: { ...headers, "Content-Security-Policy": REJECTED_CSP } })
  }
  const viewer = { ...headers, ...PREVIEW_HEADERS, "Content-Type": "text/html; charset=utf-8" }
  const { docId, blockId } = await params
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
    const html = await loadDocHtml(docId, blockId, signal)
    if (html) return new Response(html, { headers: viewer })
  } catch {
    // Network failures may contain a signed URL.
  }
  // Frame load/error events cannot tell the parent whether a preview succeeded.
  return new Response("<!doctype html><p>Preview unavailable. Use the Notion link below.</p>", {
    status: 404,
    headers: viewer,
  })
}
