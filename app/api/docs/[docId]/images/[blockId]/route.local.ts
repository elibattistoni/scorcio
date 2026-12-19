import { loadDocImage } from "@/lib/notion/doc-image.local"
import { isAllowedHost } from "@/lib/security"

export const dynamic = "force-dynamic"

const headers = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
}

export async function GET(request: Request, { params }: { params: Promise<{ docId: string; blockId: string }> }) {
  const site = request.headers.get("sec-fetch-site")
  if (!isAllowedHost(request.headers.get("host")) || (site && site !== "same-origin")) {
    return new Response(null, { status: 403, headers })
  }
  const { docId, blockId } = await params
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)])
    const image = await loadDocImage(docId, blockId, signal)
    if (image) return new Response(image.data, { headers: { ...headers, "Content-Type": image.type } })
  } catch {
    // Network errors may include a signed URL. Never return or log them.
  }
  return new Response(null, { status: 404, headers })
}
