import { apiError, apiJson } from "@/lib/notion/api"
import { readDiagnostics } from "@/lib/notion/diagnostics.local"

export const dynamic = "force-dynamic"

// Reads only the local log, with the same Host check as the dashboard.
export function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("since")
  const since = raw === null ? 0 : Date.parse(raw)
  if (!Number.isFinite(since)) return apiError("Use an ISO timestamp for since.", 400)
  try {
    return apiJson(readDiagnostics(since))
  } catch {
    return apiError("Couldn't read local Notion diagnostics.", 503)
  }
}
