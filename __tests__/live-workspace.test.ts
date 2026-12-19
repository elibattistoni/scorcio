/** @jest-environment node */
import type { Task, Workspace } from "@/lib/data/types"
import type { CheckScope } from "@/lib/data/source"
import { DEFAULT_RATE_LIMIT_WAIT_MS, MAX_RATE_LIMIT_WAIT_MS, rateLimitWaitMs } from "@/lib/notion/errors"
import {
  createLiveWorkspace,
  FULL_READ_MS,
  MIN_CHECK_GAP_MS,
  sinceOf,
  SINCE_OVERLAP_MS,
} from "@/lib/notion/live-workspace"

// The real module reads Notion through workspace.ts; these tests give it a fake `read` and clock.
jest.mock("@/lib/notion/workspace", () => ({ readWorkspace: jest.fn() }))

// Made-up rows (AGENTS.md: no real Notion content in tests).
const task = (id: string, over: Partial<Task> = {}): Task => ({
  id,
  name: `Task ${id}`,
  projectId: null,
  status: "todo",
  priority: null,
  type: "task",
  release: null,
  tags: [],
  due: null,
  start: null,
  completed: null,
  parentId: null,
  blockedBy: [],
  blocking: [],
  blockedByTruncated: false,
  blockingTruncated: false,
  branch: null,
  prLink: null,
  checklistProgress: null,
  timeSpentMin: null,
  timeSpentPartial: false,
  created: "2026-11-20T09:00:00",
  lastEdited: "2026-11-29T20:00:00",
  ...over,
})
const projects = ["a", "b"].map(id => ({ id, name: id, area: null, type: null, stage: null }))
const ws = (tasks: Task[], over: Partial<Workspace> = {}): Workspace => ({ projects, tasks, docs: [], ...over })

// 29 Nov 2026, 19:30:30 UTC: half a minute past the minute, to see the rounding.
const T0 = Date.UTC(2026, 10, 29, 19, 30, 30)

function setup() {
  // Both clocks move together unless a test steps the wall clock on its own.
  let wall = T0
  let mono = 1_000
  let token = 0
  const read = jest.fn<Promise<Workspace>, [string?, CheckScope?]>()
  const record = jest.fn()
  const live = createLiveWorkspace({ read, record, now: () => wall, elapsed: () => mono, tokenGeneration: () => token })
  return {
    live,
    read,
    record,
    /** The token was renewed after a 401 (client.ts resetNotion). */
    renewToken: () => token++,
    advance: (ms: number) => {
      wall += ms
      mono += ms
    },
    /** This machine's clock is set back or forward (by hand, or a sync): elapsed time doesn't change. */
    stepWallClock: (ms: number) => (wall += ms),
  }
}

it("retains field names on empty checks and drops unavailable fields on a schema refresh", async () => {
  const { read, live, advance } = setup()
  const taskFields = [{ id: "field:number:n" as const, label: "Volume" }]
  read
    .mockResolvedValueOnce(ws([task("1")], { taskFields }))
    .mockResolvedValueOnce(ws([], { taskFields: [] }))
    .mockResolvedValueOnce(ws([task("1")], { taskFields: [] }))
  await live.load()
  advance(MIN_CHECK_GAP_MS)
  expect((await live.load("docs:a")).taskFields).toEqual(taskFields)
  advance(MIN_CHECK_GAP_MS)
  expect((await live.load("tasks:a")).taskFields).toEqual([])
})

describe("sinceOf", () => {
  it("starts two minutes before the check, rounded down to the minute, in UTC", () => {
    expect(SINCE_OVERLAP_MS).toBe(2 * 60_000)
    expect(sinceOf(T0)).toBe("2026-11-29T19:28:00.000Z")
    expect(sinceOf(Date.UTC(2026, 10, 29, 19, 30, 0))).toBe("2026-11-29T19:28:00.000Z")
  })

  it("still covers an edit stamped by Notion when this clock runs 75 s ahead", () => {
    // Real time 12:00:45, this clock says 12:02:00. An edit right after the check is stamped 12:00
    // (Notion rounds down); the next check must ask from 12:00 or earlier.
    const checkedAt = Date.UTC(2026, 10, 30, 12, 2, 0)
    expect(sinceOf(checkedAt) <= "2026-11-30T12:00:00.000Z").toBe(true)
  })
})

describe("rateLimitWaitMs", () => {
  const limited = (headers: unknown) => ({ code: "rate_limited", headers })
  it("reads Retry-After in seconds from a 429, as Headers or a plain object", () => {
    expect(rateLimitWaitMs(limited(new Headers({ "Retry-After": "30" })))).toBe(30_000)
    expect(rateLimitWaitMs(limited({ "retry-after": "2" }))).toBe(2_000)
  })
  it("falls back to DEFAULT_RATE_LIMIT_WAIT_MS without a usable Retry-After", () => {
    expect(rateLimitWaitMs(limited(new Headers()))).toBe(DEFAULT_RATE_LIMIT_WAIT_MS)
    expect(rateLimitWaitMs(limited({ "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }))).toBe(
      DEFAULT_RATE_LIMIT_WAIT_MS,
    )
    expect(rateLimitWaitMs(limited(undefined))).toBe(DEFAULT_RATE_LIMIT_WAIT_MS)
  })
  it("takes Retry-After: 0 as no wait", () => {
    expect(rateLimitWaitMs(limited({ "retry-after": "0" }))).toBe(0)
  })
  it("uses a 529's explicit Retry-After, otherwise leaves backoff to the SDK", () => {
    const overload = (headers: unknown) => ({ code: "service_overload", headers })
    expect(rateLimitWaitMs(overload(new Headers({ "Retry-After": "30" })))).toBe(30_000)
    expect(rateLimitWaitMs(overload(new Headers()))).toBeNull()
    expect(rateLimitWaitMs(overload(new Headers({ "Retry-After": "invalid" })))).toBeNull()
  })
  it("never waits longer than MAX_RATE_LIMIT_WAIT_MS, and ignores forms other than whole seconds", () => {
    expect(rateLimitWaitMs(limited({ "retry-after": "86400" }))).toBe(MAX_RATE_LIMIT_WAIT_MS)
    // "1e308" seconds would be Infinity ms: every Notion request blocked until a restart.
    for (const odd of ["1e308", "1.5", "-3", "Infinity", "30s", ""]) {
      const wait = rateLimitWaitMs(limited({ "retry-after": odd }))
      expect(wait).toBe(DEFAULT_RATE_LIMIT_WAIT_MS)
    }
  })
  it("is null for any other error", () => {
    expect(rateLimitWaitMs({ code: "service_unavailable" })).toBeNull()
    expect(rateLimitWaitMs(new Error("network"))).toBeNull()
  })
})

describe("live workspace", () => {
  it("shares one workspace check for unknown IDs queued behind a project check", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValue(ws([]))
    await live.load()
    advance(30_000)
    const active = live.load("tasks:a")
    const waiting = Array.from({ length: 12 }, (_, i) => live.load(`docs:${String(i).padStart(32, "0")}`))
    await active
    const replies = await Promise.all(waiting)
    expect(replies.every(r => r === replies[0] && r.check?.scope === "workspace")).toBe(true)
    expect(read.mock.calls).toEqual([[], [sinceOf(T0), "tasks:a"], [sinceOf(T0)]])
  })

  it("drops canceled waiters without interrupting a check shared by two tabs", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValue(ws([]))
    await live.load()
    advance(30_000)
    const controller = new AbortController()
    const first = live.load("tasks:a", controller.signal)
    const shared = live.load("tasks:a")
    const queued = live.load("docs:b", controller.signal)
    controller.abort()
    await expect(queued).rejects.toBe(controller.signal.reason)
    expect(await shared).toBe(await first)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("shares the wait after a project check renews the token and its full read fails", async () => {
    const { live, read, advance, renewToken } = setup()
    read.mockResolvedValue(ws([]))
    await live.load()
    advance(30_000)
    const failure = new Error("offline")
    read
      .mockImplementationOnce(async () => {
        renewToken()
        return ws([])
      })
      .mockRejectedValueOnce(failure)
    await expect(live.load("tasks:a")).rejects.toBe(failure)
    advance(MIN_CHECK_GAP_MS - 1)
    await expect(live.load("docs:b")).rejects.toBe(failure)
    expect(read).toHaveBeenCalledTimes(3)
    advance(1)
    expect((await live.load("docs:b")).check?.scope).toBe("workspace")
    expect(read).toHaveBeenLastCalledWith()
  })

  it("shares matching checks, serializes two projects and keeps independent change windows", async () => {
    const { live, read, advance, record } = setup()
    read.mockResolvedValue(ws([]))
    expect((await live.load("tasks:a")).check).toEqual({ scope: "workspace", at: T0 })
    advance(90_000)
    let finish!: (w: Workspace) => void
    read
      .mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
      .mockResolvedValueOnce(ws([task("b1", { projectId: "b" })]))
    const a = live.load("tasks:a")
    expect(live.load("tasks:a")).toBe(a)
    const b = live.load("tasks:b")
    expect(read).toHaveBeenCalledTimes(2)
    finish(ws([task("a1", { projectId: "a" })]))
    expect((await b).tasks.map(t => t.id)).toEqual(["a1", "b1"])
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0), "tasks:b")
    const cached = await live.load("tasks:a")
    expect(cached.check).toEqual({ scope: "tasks:a", at: T0 + 90_000 })
    expect(cached.tasks).toHaveLength(2)
    expect(read).toHaveBeenCalledTimes(3)
    // B waited for A and ran its own query. Only the second caller for A shared a result.
    expect(record.mock.calls).toEqual([
      [{ kind: "shared", category: "workspace" }],
      [{ kind: "cache-hit", category: "workspace" }],
    ])

    advance(65_000)
    await live.load("tasks:a")
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0 + 90_000), "tasks:a")
    await live.load("docs:a")
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0), "docs:a")
    await live.load()
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0))
    expect((await live.load("tasks:b")).check).toEqual({ scope: "workspace", at: T0 + 155_000 })
    expect(read).toHaveBeenCalledTimes(6)
  })

  it("moves by ID, then reconciles deletions, time and dependencies on the next full read", async () => {
    const { live, read, advance } = setup()
    const moved = task("1", { projectId: "b" })
    const updated = { ...moved, timeSpentMin: 35, blockedBy: ["3"] }
    read
      .mockResolvedValueOnce(ws([task("1", { projectId: "a" }), task("2")]))
      .mockResolvedValueOnce(ws([moved]))
      .mockResolvedValueOnce(ws([updated, task("3", { projectId: "a" })]))
    await live.load()
    advance(60_000)
    expect((await live.load("tasks:b")).tasks).toEqual([moved, task("2")])
    advance(FULL_READ_MS - 60_000)
    const next = await live.load("docs:a")
    expect(next.check?.scope).toBe("workspace")
    expect(next.tasks).toEqual([updated, task("3", { projectId: "a" })])
    expect(read).toHaveBeenLastCalledWith()
  })

  it("shares failures by scope until a workspace success covers them", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValue(ws([]))
    await live.load()
    advance(30_000)
    read.mockRejectedValueOnce(new Error("a")).mockRejectedValueOnce(new Error("b"))
    await expect(live.load("tasks:a")).rejects.toThrow("a")
    await expect(live.load("tasks:b")).rejects.toThrow("b")
    await expect(live.load("tasks:a")).rejects.toThrow("a")
    const all = await live.load()
    expect(await live.load("tasks:a")).toBe(all)
    expect(read).toHaveBeenCalledTimes(4)
  })

  it("keeps the previous cursor after failure and honors a rate limit across projects", async () => {
    const { live, read, advance } = setup()
    const limited = { code: "rate_limited", headers: { "retry-after": "45" } }
    read.mockResolvedValue(ws([]))
    await live.load()
    advance(90_000)
    read.mockRejectedValueOnce(limited)
    await expect(live.load("tasks:a")).rejects.toBe(limited)
    advance(30_000)
    await expect(live.load("docs:b")).rejects.toBe(limited)
    advance(15_000)
    await live.load("tasks:a")
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0), "tasks:a")
    expect(read).toHaveBeenCalledTimes(3)
  })

  it("reads everything first, then only the rows changed since the previous check", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("b")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a", "b"])
    expect(read).toHaveBeenLastCalledWith()

    advance(20_000)
    read.mockResolvedValueOnce(ws([task("b", { status: "in progress" }), task("c")]))
    const next = await live.load()
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0))
    // b replaced in place with its new values, c added, a kept.
    expect(next.tasks.map(t => [t.id, t.status])).toEqual([
      ["a", "todo"],
      ["b", "in progress"],
      ["c", "todo"],
    ])
  })

  it("asks Notion at most once per gap: a request in the gap gets the snapshot", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValue(ws([task("a")]))
    const first = await live.load()
    advance(MIN_CHECK_GAP_MS - 1)
    expect(await live.load()).toBe(first)
    expect(read).toHaveBeenCalledTimes(1)
    advance(1)
    await live.load()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("shares a check that is still running (two tabs, a quick reload)", async () => {
    const { live, read } = setup()
    let release!: (w: Workspace) => void
    read.mockReturnValueOnce(new Promise(r => (release = r)))
    const a = live.load()
    const b = live.load()
    expect(b).toBe(a)
    release(ws([task("a")]))
    await Promise.all([a, b])
    expect(read).toHaveBeenCalledTimes(1)
  })

  it("reads everything again after FULL_READ_MS, which drops rows moved to the trash", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("b")]))
    await live.load()
    advance(FULL_READ_MS - 1)
    read.mockResolvedValueOnce(ws([]))
    expect((await live.load()).tasks).toHaveLength(2) // changed rows only: b's absence says nothing
    advance(MIN_CHECK_GAP_MS) // past FULL_READ_MS since the first read
    read.mockResolvedValueOnce(ws([task("a")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a"])
    expect(read).toHaveBeenLastCalledWith()
  })

  it("merges projects and docs too, projects sorted by name", async () => {
    const { live, read, advance } = setup()
    const project = (id: string, name: string) => ({ id, name, area: null, type: null, stage: null })
    read.mockResolvedValueOnce(ws([], { projects: [project("p1", "Beta")] }))
    await live.load()
    advance(MIN_CHECK_GAP_MS)
    const doc = { id: "d1", name: "Brief", projectId: "p1", type: null, lastEdited: "2026-11-29T20:00:00" }
    read.mockResolvedValueOnce(ws([], { projects: [project("p2", "Alpha")], docs: [doc] }))
    const next = await live.load()
    expect(next.projects.map(p => p.name)).toEqual(["Alpha", "Beta"])
    expect(next.docs).toEqual([doc])
  })

  it("after a failed check: the same error during the gap, then it asks again from the last good check", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()

    advance(20_000)
    const error = new Error("rate_limited")
    read.mockRejectedValueOnce(error)
    await expect(live.load()).rejects.toBe(error)
    advance(MIN_CHECK_GAP_MS - 1)
    await expect(live.load()).rejects.toBe(error)
    expect(read).toHaveBeenCalledTimes(2)

    advance(1)
    read.mockResolvedValueOnce(ws([task("a", { status: "done" })]))
    expect((await live.load()).tasks[0].status).toBe("done")
    // The failed check moved nothing: "changed since" still counts from the first one.
    expect(read).toHaveBeenLastCalledWith(sinceOf(T0))
  })

  it("keeps checking when this machine's clock is set back: elapsed time decides, not the wall clock", async () => {
    const { live, read, advance, stepWallClock } = setup()
    read.mockResolvedValue(ws([task("a")]))
    await live.load()
    stepWallClock(-5 * 60_000)
    advance(MIN_CHECK_GAP_MS)
    await live.load()
    expect(read).toHaveBeenCalledTimes(2) // not served from the snapshot until the clock catches up
  })

  it("does the full read on time even when this machine's clock is set back", async () => {
    const { live, read, advance, stepWallClock } = setup()
    read.mockResolvedValue(ws([task("a")]))
    await live.load()
    stepWallClock(-10 * 60_000)
    advance(FULL_READ_MS)
    await live.load()
    expect(read).toHaveBeenLastCalledWith()
  })

  it("after a 429, waits as long as Notion's Retry-After before asking again, for every caller", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()

    advance(20_000)
    const limited = Object.assign(new Error("rate limited"), {
      code: "rate_limited",
      headers: new Headers({ "retry-after": "30" }),
    })
    read.mockRejectedValueOnce(limited)
    await expect(live.load()).rejects.toBe(limited)
    // Another tab, a focus event, a later poll: all inside the 30 s get the error without a request.
    advance(29_999)
    await expect(live.load()).rejects.toBe(limited)
    expect(read).toHaveBeenCalledTimes(2)

    advance(1)
    read.mockResolvedValueOnce(ws([]))
    await live.load()
    expect(read).toHaveBeenCalledTimes(3)
  })

  it("counts a 429's wait from when the error arrived, not from when the check started", async () => {
    const { live, read, advance } = setup()
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()

    advance(20_000)
    const limited = Object.assign(new Error("rate limited"), {
      code: "rate_limited",
      headers: new Headers({ "retry-after": "30" }),
    })
    let reject!: (e: unknown) => void
    read.mockReturnValueOnce(new Promise((_, r) => (reject = r)))
    const slow = live.load()
    const other = live.load() // another tab while it runs: shares it
    advance(8_000) // the 429 takes 8 s to come back
    reject(limited)
    await expect(slow).rejects.toBe(limited)
    await expect(other).rejects.toBe(limited)

    // 30 s from the start of the check would be 22 s from now: still inside Notion's wait.
    advance(29_999)
    await expect(live.load()).rejects.toBe(limited)
    expect(read).toHaveBeenCalledTimes(2)
    advance(1)
    read.mockResolvedValueOnce(ws([]))
    await live.load()
    expect(read).toHaveBeenCalledTimes(3)
  })

  it("reads everything after the token was renewed: rows only the old token could see are dropped", async () => {
    const { live, read, advance, renewToken } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("secret")]))
    await live.load()
    renewToken()
    advance(MIN_CHECK_GAP_MS)
    read.mockResolvedValueOnce(ws([task("a")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a"])
    expect(read).toHaveBeenLastCalledWith()
  })

  it("doesn't reuse rows from the old token inside the gap: a renewal elsewhere means a full read now", async () => {
    const { live, read, advance, renewToken } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("secret")]))
    await live.load()
    advance(1_000)
    renewToken() // e.g. a task's page got a 401 and renewed the token
    read.mockResolvedValueOnce(ws([task("a")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a"])
    expect(read).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenLastCalledWith()
  })

  it("doesn't merge changed rows read while the token was renewed: it reads everything instead", async () => {
    const { live, read, advance, renewToken } = setup()
    read.mockResolvedValueOnce(ws([task("a"), task("secret")]))
    await live.load()
    advance(MIN_CHECK_GAP_MS)
    // The changed-rows query gets a 401, the token is renewed, the retry answers with the new token.
    read.mockImplementationOnce(async () => {
      renewToken()
      return ws([task("a", { status: "done" })])
    })
    read.mockResolvedValueOnce(ws([task("a", { status: "done" })]))
    const next = await live.load()
    expect(next.tasks.map(t => [t.id, t.status])).toEqual([["a", "done"]])
    expect(read).toHaveBeenCalledTimes(3)
    expect(read).toHaveBeenLastCalledWith()
  })

  it("reads everything once more when the token is renewed during a full read, never in a loop", async () => {
    const { live, read, renewToken } = setup()
    // The first full read answers with rows from the old token, after a renewal elsewhere.
    read.mockImplementationOnce(async () => {
      renewToken()
      return ws([task("a"), task("secret")])
    })
    read.mockResolvedValueOnce(ws([task("a")]))
    expect((await live.load()).tasks.map(t => t.id)).toEqual(["a"])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("after a second renewal in a row, sends the rows and reads everything on the next check", async () => {
    const { live, read, advance, renewToken } = setup()
    read.mockImplementation(async () => {
      renewToken()
      return ws([task("a")])
    })
    await live.load()
    expect(read).toHaveBeenCalledTimes(2) // one retry, no more
    read.mockReset()
    read.mockResolvedValue(ws([task("a")]))
    advance(MIN_CHECK_GAP_MS)
    await live.load()
    expect(read).toHaveBeenLastCalledWith() // a full read, not changed rows
  })

  it("keeps trying a full read until the first one works", async () => {
    const { live, read, advance } = setup()
    read.mockRejectedValueOnce(new Error("no token"))
    await expect(live.load()).rejects.toThrow("no token")
    advance(MIN_CHECK_GAP_MS)
    read.mockResolvedValueOnce(ws([task("a")]))
    await live.load()
    expect(read).toHaveBeenLastCalledWith()
  })
})
