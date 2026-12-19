import "server-only"
import type { CheckScope, WorkspaceResult } from "@/lib/data/source"
import type { Doc, Project, Task, Workspace } from "@/lib/data/types"
import { notionTokenGeneration } from "./client"
import { recordDiagnostic, type RecordDiagnostic } from "./diagnostics.local"
import { rateLimitWaitMs } from "./errors"
import { readWorkspace } from "./workspace"

// Live updates, server side. The server keeps the last workspace it read (the only cache: Notion stays
// the database). Tabs share a snapshot, but a check for one project can't cover another project.
//
// - Last edited is rounded down to the minute, and this machine's clock can differ from Notion's: each
//   check asks for the rows edited since SINCE_OVERLAP_MS (2 min) before the previous check started,
//   so a clock up to about a minute ahead or behind misses nothing. Rows seen before come back and
//   replace themselves with their current values (the merge compares nothing by timestamp).
// - Elapsed times (the gap between checks, the full read, a 429's wait) use a monotonic clock: a change
//   of this machine's clock can't freeze the checks or skip a full read. Wall time gives the "changed
//   since" date and the check time shown in the browser.
// - "Changed since" can't see rows that left: a page moved to the trash is no longer returned. A full
//   read every FULL_READ_MS drops them, and also picks up any change Notion didn't stamp on the row.
// - A 429 or 529 from Notion pauses requests until its Retry-After is over (client.ts),
//   and here every tab gets the same error without even starting a check until then.
// - After the token is renewed (a 401, client.ts), the next answer comes from a full read: a new token
//   may see fewer pages, and rows read with the old one must not stay in the snapshot.

/** A check younger than this is served from the snapshot without asking Notion (many tabs, focus events). */
export const MIN_CHECK_GAP_MS = 5_000

/** How often a check reads everything instead of the changed rows (drops trashed rows). */
export const FULL_READ_MS = 5 * 60_000

/**
 * How far before the previous check's start "changed since" begins: one minute because Last edited is
 * rounded down to the minute, one more for a difference between this machine's clock and Notion's.
 * It costs a few more rows per query, not more requests.
 */
export const SINCE_OVERLAP_MS = 2 * 60_000

interface Snapshot {
  taskFields?: Workspace["taskFields"]
  projects: Map<string, Project>
  tasks: Map<string, Task>
  docs: Map<string, Doc>
  /** Start of the last full read (monotonic clock). */
  fullAt: number
  /** The workspace check covers every scope until a more specific check succeeds. */
  workspace: Stamp
  partial: Map<CheckScope, Stamp>
  /** The token generation the rows were read with (client.ts). */
  token: number
  /** The workspace as the API returns it, built once per check. */
  view: WorkspaceResult
}

interface Stamp {
  scope: CheckScope
  at: number // wall clock: changed-since filter and visible check time
  startedAt: number // monotonic clock: sharing recent checks
}

const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map(r => [r.id, r]))

type Rows = Pick<Snapshot, "projects" | "tasks" | "docs" | "taskFields">

function viewOf(s: Rows): Workspace {
  return {
    taskFields: s.taskFields,
    projects: [...s.projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    tasks: [...s.tasks.values()],
    docs: [...s.docs.values()],
  }
}

/** The start of "changed since": SINCE_OVERLAP_MS before `checkedAt`, rounded down to the minute, in UTC. */
export function sinceOf(checkedAt: number): string {
  const ms = checkedAt - SINCE_OVERLAP_MS
  return new Date(ms - (ms % 60_000)).toISOString()
}

export interface LiveWorkspaceOptions {
  /** Reads every row, or only the rows edited at or after `sinceISO`. */
  read?: typeof readWorkspace
  /** Wall clock, ms since epoch: for "changed since" and the check time sent to the browser. */
  now?: () => number
  /** Monotonic clock, ms: for every elapsed time. */
  elapsed?: () => number
  /** Changes each time the Notion token is renewed (client.ts). */
  tokenGeneration?: () => number
  record?: RecordDiagnostic
}

export function createLiveWorkspace({
  read = readWorkspace,
  now = Date.now,
  elapsed = () => performance.now(),
  tokenGeneration = notionTokenGeneration,
  record = recordDiagnostic,
}: LiveWorkspaceOptions = {}) {
  let snapshot: Snapshot | undefined
  let inFlight: { scope: CheckScope; run: Promise<WorkspaceResult> } | undefined
  const failures = new Map<CheckScope, { until: number; error: unknown }>()

  function save(rows: Rows, stamp: Stamp, token: number, previous?: Snapshot) {
    // Even a workspace delta covers every project. Discard older per-project cursors together.
    const all = !previous || stamp.scope === "workspace"
    if (all) failures.clear()
    else failures.delete(stamp.scope)
    const partial = all ? new Map<CheckScope, Stamp>() : previous.partial
    if (!all) partial.set(stamp.scope, stamp)
    const view = { ...viewOf(rows), check: { scope: stamp.scope, at: stamp.at } }
    snapshot = {
      ...rows,
      token,
      view,
      partial,
      fullAt: previous?.fullAt ?? stamp.startedAt,
      workspace: all ? stamp : previous.workspace,
    }
    return view
  }

  async function readAll(stamp: Stamp, again = false): Promise<WorkspaceResult> {
    const token = tokenGeneration()
    const all = await read()
    // Retry once if the token changed during the read. A second renewal forces the next read too.
    if (!again && tokenGeneration() !== token) return readAll(stamp, true)
    const rows = {
      taskFields: all.taskFields,
      projects: byId(all.projects),
      tasks: byId(all.tasks),
      docs: byId(all.docs),
    }
    return save(rows, { ...stamp, scope: "workspace" }, token)
  }

  async function merge(current: Snapshot, stamp: Stamp, since: string) {
    const changed = stamp.scope === "workspace" ? await read(since) : await read(since, stamp.scope)
    if (current.token !== tokenGeneration()) return readAll(stamp)
    // Only merge after all queries succeed. Missing rows can be moves or deletions: only a full
    // read can remove them. A move returned for its new project replaces the original by ID.
    return save(
      {
        // A Docs check or an empty delta says nothing about the Tasks schema.
        taskFields: changed.tasks.length ? changed.taskFields : current.taskFields,
        projects: new Map([...current.projects, ...byId(changed.projects)]),
        tasks: new Map([...current.tasks, ...byId(changed.tasks)]),
        docs: new Map([...current.docs, ...byId(changed.docs)]),
      },
      stamp,
      current.token,
      current,
    )
  }

  function load(requested: CheckScope = "workspace", signal?: AbortSignal): Promise<WorkspaceResult> {
    // Drop canceled waiters before starting work. A running check may still serve other tabs.
    if (signal?.aborted) return Promise.reject(signal.reason)
    // Only known projects get separate queries and cache entries. Unknown IDs share the
    // workspace check, which can also discover newly created projects.
    if (requested !== "workspace" && !snapshot?.projects.has(requested.split(":")[1])) requested = "workspace"
    // Serialize different scopes so two merges can't overwrite each other. After waiting, check
    // coverage again: the first check may have turned into a full read (e.g. token renewal).
    if (inFlight) {
      if (inFlight.scope === "workspace" || inFlight.scope === requested) {
        record({ kind: "shared", category: "workspace" })
        return inFlight.run
      }
      const retry = () => load(requested, signal)
      return inFlight.run.then(retry, retry)
    }
    const startedAt = elapsed()
    for (const [scope, failure] of failures) {
      if (startedAt >= failure.until) failures.delete(scope)
      else if (scope === "workspace" || scope === requested) {
        record({ kind: "cooldown", category: "workspace" })
        return Promise.reject(failure.error)
      }
    }
    const current = snapshot
    const full = !current || startedAt - current.fullAt >= FULL_READ_MS || current.token !== tokenGeneration()
    const scope = full ? "workspace" : requested
    const stamp = { scope, startedAt, at: now() }
    const last = current?.partial.get(scope) ?? current?.workspace
    if (!full && last && startedAt - last.startedAt < MIN_CHECK_GAP_MS) {
      record({ kind: "cache-hit", category: "workspace" })
      // Another scope may have changed the rows since this scope's last successful check.
      return Promise.resolve(
        current.view.check?.scope === last.scope
          ? current.view
          : { ...current.view, check: { scope: last.scope, at: last.at } },
      )
    }
    const check = full || !last ? readAll(stamp) : merge(current, stamp, sinceOf(last.at))
    const run = check
      .catch((error: unknown) => {
        const wait = rateLimitWaitMs(error)
        // A token change invalidates every scope, including a failed full read inside merge.
        const failedScope = wait !== null || current?.token !== tokenGeneration() ? "workspace" : scope
        if (failedScope === "workspace") failures.clear()
        failures.set(failedScope, {
          until: elapsed() + Math.max(MIN_CHECK_GAP_MS, wait ?? 0),
          error,
        })
        throw error
      })
      .finally(() => {
        inFlight = undefined
      })
    inFlight = { scope, run }
    return run
  }

  return { load }
}

const live = createLiveWorkspace()
export const loadWorkspace = live.load
