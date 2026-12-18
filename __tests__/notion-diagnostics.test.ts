/** @jest-environment node */
import { Client } from "@notionhq/client"
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createRateLimitPause, fetchWithDeadline } from "@/lib/notion/client"
import { createDiagnosticsStore, diagnosticsDirectory, type DiagnosticEvent } from "@/lib/notion/diagnostics.local"
import { createLiveWorkspace } from "@/lib/notion/live-workspace"

const fakePage = "11111111-2222-3333-4444-555555555555"
const url = `https://api.notion.com/v1/pages/${fakePage}`
const limited = (status: 429 | 529, wait: string, reason = "public_api_endpoint_rate_limit") =>
  Response.json(
    {
      object: "error",
      status,
      code: status === 429 ? "rate_limited" : "service_overload",
      message: "private-message",
      additional_data: { rate_limit_reason: reason, private: "private-content" },
    },
    { status, headers: { "retry-after": wait, "x-private": "private-header" } },
  )

describe("outgoing Notion diagnostics", () => {
  let entries: DiagnosticEvent[]
  let send: jest.SpiedFunction<typeof fetch>
  let pause: ReturnType<typeof createRateLimitPause>
  let fetchNotion: typeof fetch

  beforeEach(() => {
    entries = []
    send = jest.spyOn(globalThis, "fetch")
    pause = createRateLimitPause(() => 0)
    fetchNotion = fetchWithDeadline(1000, pause, e => entries.push(e))
  })
  afterEach(() => jest.restoreAllMocks())

  it("counts successful SDK retries as another outgoing request and classifies the reason", async () => {
    send.mockResolvedValueOnce(limited(429, "0")).mockResolvedValueOnce(Response.json({ object: "page" }))
    const client = new Client({
      auth: "private-token",
      fetch: fetchNotion,
      retry: { maxRetries: 1, maxRetryDelayMs: 1 },
    })
    await client.pages.retrieve({ page_id: fakePage })
    expect(send).toHaveBeenCalledTimes(2)
    expect(entries).toEqual([
      { kind: "request", category: "page", status: 429, reason: "public_api_endpoint_rate_limit", requestedWaitMs: 0 },
      { kind: "request", category: "page", retry: "sdk", status: 200 },
    ])
    expect(JSON.stringify(entries)).not.toMatch(/private|11111111|notion\.com/)
  })

  it.each([429, 529] as const)("records a real %i and its blocked retry separately", async status => {
    send.mockResolvedValueOnce(limited(status, "30", "private-unknown-reason"))
    const client = new Client({
      auth: "private-token",
      fetch: fetchNotion,
      retry: { maxRetries: 1, maxRetryDelayMs: 1 },
    })
    await expect(client.pages.retrieve({ page_id: fakePage })).rejects.toMatchObject({ status })
    expect(send).toHaveBeenCalledTimes(1)
    expect(entries).toEqual([
      {
        kind: "request",
        category: "page",
        status,
        reason: status === 429 ? "other" : undefined,
        requestedWaitMs: 30_000,
      },
      { kind: "paused", category: "page", retry: "sdk", status, requestedWaitMs: 30_000 },
    ])
  })

  it("distinguishes simultaneous requests to the same URL from retries", async () => {
    send.mockImplementation(async () => Response.json({ object: "page" }))
    const client = new Client({ auth: "private-token", fetch: fetchNotion })
    await Promise.all([client.pages.retrieve({ page_id: fakePage }), client.pages.retrieve({ page_id: fakePage })])
    expect(entries).toEqual([
      { kind: "request", category: "page", status: 200 },
      { kind: "request", category: "page", status: 200 },
    ])
  })

  it("uses the documented numeric wait in the response body when the header is unavailable", async () => {
    send.mockResolvedValueOnce(Response.json({ additional_data: { retry_after: "12" } }, { status: 529 }))
    await fetchNotion(url)
    expect(entries).toEqual([{ kind: "request", category: "page", status: 529, requestedWaitMs: 12000 }])
    expect(pause.remainingMs()).toBe(12000)
  })

  it("allows the SDK's retry after a 529 without a reported wait", async () => {
    send
      .mockResolvedValueOnce(
        Response.json({ object: "error", status: 529, code: "service_overload", message: "Busy" }, { status: 529 }),
      )
      .mockResolvedValueOnce(Response.json({ object: "page" }))
    const client = new Client({
      auth: "private-token",
      fetch: fetchNotion,
      retry: { maxRetries: 1, maxRetryDelayMs: 1 },
    })
    await client.pages.retrieve({ page_id: fakePage })
    expect(pause.remainingMs()).toBe(0)
    expect(send).toHaveBeenCalledTimes(2)
    expect(entries).toEqual([
      { kind: "request", category: "page", status: 529 },
      { kind: "request", category: "page", status: 200, retry: "sdk" },
    ])
  })

  it("counts an HTTP failure, a network failure and a cancelled attempt without retaining error text", async () => {
    send.mockResolvedValueOnce(Response.json({ message: "private-failure" }, { status: 500 }))
    send.mockRejectedValueOnce(new Error("private-network-failure"))
    await fetchNotion(url)
    await expect(fetchNotion(url)).rejects.toThrow("private-network-failure")
    const signal = AbortSignal.abort()
    await expect(fetchNotion(url, { signal })).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(2)
    expect(entries).toEqual([
      { kind: "request", category: "page", status: 500 },
      { kind: "request", category: "page", failure: "network" },
      { kind: "cancelled", category: "page" },
    ])
    expect(JSON.stringify(entries)).not.toContain("private")
  })
})

describe("local diagnostics storage", () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "scorcio-diagnostics-"))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("keeps the normal desktop path and isolates each alternate port and temporary store", () => {
    const desktop = join(homedir(), "Library", "Logs", "scorcio", "notion-diagnostics")
    expect(diagnosticsDirectory("4310", undefined)).toBe(desktop)
    expect(diagnosticsDirectory(undefined, undefined)).toBe(desktop)
    expect(diagnosticsDirectory("4313", undefined)).toBe(desktop + "-4313")
    expect(diagnosticsDirectory("4314", undefined)).toBe(desktop + "-4314")
    expect(diagnosticsDirectory("4310", dir)).toBe(dir)
    const first = createDiagnosticsStore(diagnosticsDirectory("4310", join(dir, "first")), 256)
    const second = createDiagnosticsStore(diagnosticsDirectory("4313", join(dir, "second")), 256)
    first.append({ kind: "request", category: "page", status: 200 })
    for (let i = 0; i < 50; i++) second.append({ kind: "request", category: "query", status: 200 })
    expect(first.read().byCategory).toEqual({ page: 1 })
    expect(second.read().byCategory.query).toBeGreaterThan(0)
    expect(second.read().byCategory.page).toBeUndefined()
    expect(first.read().counts.request).toBe(1)
  })

  it("counts a known sequence, filters by time, survives a new store and strips unexpected fields", () => {
    let time = 10
    const store = createDiagnosticsStore(dir, 10_000, () => time)
    const unsafe = { kind: "request" as const, category: "page" as const, status: 429, token: "private-token", url }
    store.append(unsafe)
    time++
    store.append({ kind: "paused", category: "query", status: 429, retry: "sdk" })
    store.append({ kind: "request", category: "page", retry: "sdk", status: 200 })
    store.append({ kind: "cache-hit", category: "workspace" })
    const restarted = createDiagnosticsStore(dir, 10_000)
    expect(restarted.read()).toMatchObject({
      oldestRetainedAt: 10,
      counts: { request: 2, paused: 1, "request-retry": 1, "local-retry": 1, "cache-hit": 1 },
      byCategory: { page: 2 },
      byStatus: { "200": 1, "429": 1 },
    })
    expect(restarted.read(11).counts.request).toBe(1)
    const text = readFileSync(join(dir, "current.jsonl"), "utf8")
    expect(text).not.toMatch(/private-token|11111111|notion\.com/)
    expect(statSync(join(dir, "current.jsonl")).mode & 0o777).toBe(0o600)
  })

  it("bounds disk usage, preserves the newest entry and tolerates a stopped write", () => {
    let time = 0
    const store = createDiagnosticsStore(dir, 256, () => time++)
    for (let i = 0; i < 50; i++) store.append({ kind: "request", category: "page", status: 200 })
    expect(readdirSync(dir).sort()).toEqual(["current.jsonl", "previous.jsonl"])
    expect(readdirSync(dir).every(name => statSync(join(dir, name)).size <= 256)).toBe(true)
    const entries = store.read().entries
    expect(entries.length).toBeLessThan(50)
    expect(entries.at(-1)?.at).toBe(49)
    writeFileSync(join(dir, "current.jsonl"), '{"broken":', { flag: "a" })
    store.append({ kind: "cache-hit", category: "doc-body" })
    expect(store.read().entries.at(-1)).toMatchObject({ at: 50, kind: "cache-hit" })
  })

  it("refuses a symlink rather than following it", () => {
    const target = join(dir, "untouched")
    writeFileSync(target, "untouched", { mode: 0o600 })
    symlinkSync(target, join(dir, "current.jsonl"))
    const store = createDiagnosticsStore(dir)
    expect(() => store.append({ kind: "request", category: "page", status: 200 })).toThrow()
    expect(() => store.read()).toThrow()
    expect(readFileSync(target, "utf8")).toBe("untouched")
  })
})

it("records shared workspace checks, cache hits and cooldowns without treating them as requests", async () => {
  const entries: DiagnosticEvent[] = []
  const read = jest
    .fn()
    .mockResolvedValueOnce({ projects: [], tasks: [], docs: [] })
    .mockRejectedValueOnce(new Error("offline"))
  let now = 0
  const workspace = createLiveWorkspace({ read, elapsed: () => now, record: event => entries.push(event) })
  await Promise.all([workspace.load(), workspace.load()])
  await workspace.load()
  now = 5000
  await expect(workspace.load()).rejects.toThrow("offline")
  await expect(workspace.load()).rejects.toThrow("offline")
  expect(read).toHaveBeenCalledTimes(2)
  expect(entries).toEqual([
    { kind: "shared", category: "workspace" },
    { kind: "cache-hit", category: "workspace" },
    { kind: "cooldown", category: "workspace" },
  ])
})
