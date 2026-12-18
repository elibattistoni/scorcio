import { apiError, apiJson, notionErrorResponse } from "@/lib/notion/api"
import { isCompactId } from "@/lib/notion/ids"
import { loadWorkspace } from "@/lib/notion/live-workspace"

// Local build only (the .local.ts extension, see next.config.ts): the demo export has no API.
// Never at build time; the server's live snapshot answers (lib/notion/live-workspace.ts).
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const kind = params.get("scope")
  const project = params.get("project")
  try {
    if (kind !== null || project !== null) {
      if ((kind !== "tasks" && kind !== "docs") || !project || !isCompactId(project)) {
        return apiError("Invalid project check.", 400)
      }
      return apiJson(await loadWorkspace(`${kind}:${project}`, request.signal))
    }
    return apiJson(await loadWorkspace("workspace", request.signal))
  } catch (e) {
    if (request.signal.aborted) throw e
    return notionErrorResponse(e)
  }
}
