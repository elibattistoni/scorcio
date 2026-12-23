/** @jest-environment node */
import { once } from "node:events"
import { get } from "node:https"
import { Readable } from "node:stream"
import type { Worker, WorkerOptions } from "node:worker_threads"
import { GET } from "@/app/api/docs/[docId]/images/[blockId]/route.local"
import { GET as preview } from "@/app/api/docs/[docId]/embeds/[blockId]/route.local"
import { MAX_HTML_BYTES, staticPreview } from "@/lib/notion/doc-html.local"
import { readWithNotion } from "@/lib/notion/client"
import { DocCache, loadDocContent, MAX_DOC_EMBEDS, MAX_DOC_IMAGES, wasDocImage } from "@/lib/notion/content"
import { MAX_IMAGE_BYTES } from "@/lib/notion/doc-image.local"
import { paceBlockRead } from "@/lib/notion/pacing"
import { DOCUMENTS_DS, TASKS_DS } from "@/lib/notion/ids"

jest.mock("node:https", () => ({ get: jest.fn() }))
jest.mock("@/lib/notion/client", () => ({ readWithNotion: jest.fn() }))
jest.mock("@/lib/notion/pacing", () => ({ paceBlockRead: jest.fn() }))

// Preview workers are real ones; while `stuck` is set they loop forever instead of parsing.
const mockWorkers = { stuck: false, started: [] as Worker[] }
jest.mock("node:worker_threads", () => {
  const actual = jest.requireActual<typeof import("node:worker_threads")>("node:worker_threads")
  class MaybeStuckWorker extends actual.Worker {
    constructor(path: string, options: WorkerOptions) {
      super(mockWorkers.stuck ? "for (;;) {}" : path, mockWorkers.stuck ? { eval: true } : options)
      if (mockWorkers.stuck) mockWorkers.started.push(this)
    }
  }
  return { ...actual, Worker: MaybeStuckWorker }
})

const docId = "a".repeat(32)
const blockId = "b".repeat(32)
const other = "c".repeat(32)
const page = {
  object: "page",
  url: "",
  id: docId,
  properties: {},
  parent: { type: "data_source_id", data_source_id: DOCUMENTS_DS },
  last_edited_time: "2020-01-01T00:00:00Z",
}
const file = {
  url: "https://prod-files-secure.s3.us-west-2.amazonaws.com/garden.png?private",
  expiry_time: "2099-01-01T00:00:00Z",
}
const upload = {
  object: "block",
  type: "image",
  id: blockId,
  parent: { type: "page_id", page_id: docId },
  image: { type: "file", file, caption: [{ plain_text: "Garden" }] },
}
const pageRead = jest.fn()
const blockRead = jest.fn()
const list = jest.fn()
const request = (id = docId, block = blockId, headers: Record<string, string> = {}, signal?: AbortSignal) =>
  GET(new Request("http://127.0.0.1:4310/", { headers: { host: "127.0.0.1:4310", ...headers }, signal }), {
    params: Promise.resolve({ docId: id, blockId: block }),
  })
const png = Buffer.from("89504e470d0a1a0a", "hex")
function respond(statusCode = 200, type = "image/png", chunks = [png], length?: string) {
  const response = Object.assign(Readable.from(chunks), {
    statusCode,
    headers: { "content-type": type, "content-length": length, location: "https://example.org/" },
  })
  ;(get as unknown as jest.Mock).mockImplementation((_url, _options, callback) => {
    callback(response)
    return response
  })
  return response
}

async function openDoc(blocks: unknown[] = [upload]) {
  list.mockResolvedValue({ results: blocks, has_more: false })
  return loadDocContent(docId, undefined, { cache: new DocCache() })
}

beforeEach(async () => {
  jest.resetAllMocks()
  jest.mocked(paceBlockRead).mockImplementation(async (call, signal) => {
    signal?.throwIfAborted()
    return call()
  })
  jest
    .mocked(readWithNotion)
    .mockImplementation(read =>
      read({ pages: { retrieve: pageRead }, blocks: { retrieve: blockRead, children: { list } } } as never),
    )
  pageRead.mockResolvedValue(page)
  blockRead.mockResolvedValue(upload)
  await openDoc()
  expect(wasDocImage(docId, blockId)).toBe(true)
  pageRead.mockClear()
})

it("maps only local paths, preserves external captions and caps the server's allowed IDs", async () => {
  const images = Array.from({ length: MAX_DOC_IMAGES + 1 }, (_, i) => ({ ...upload, id: String(i).padStart(32, "0") }))
  const doc = await openDoc([
    { ...upload, image: { ...upload.image, type: "external", external: { url: "https://example.org/" } } },
    ...images,
  ])
  expect(doc?.body[0]).toMatchObject({ kind: "image", caption: [{ text: "Garden" }] })
  expect(doc?.body[0]).not.toHaveProperty("src")
  expect(doc?.body[1]).toHaveProperty("src", `/api/docs/${docId}/images/${images[0].id}`)
  expect(doc?.body.at(-1)).not.toHaveProperty("src")
  expect(JSON.stringify(doc)).not.toMatch(/amazonaws|private|example.org/)
  expect(wasDocImage(docId, images.at(-1)!.id)).toBe(false)
  expect(wasDocImage(docId, blockId)).toBe(false)
})

it("rejects foreign requests, invalid and unrelated pairs before Notion", async () => {
  const blocked: Record<string, string>[] = [{ host: "foreign.test" }, { "sec-fetch-site": "cross-site" }]
  for (const headers of blocked) {
    expect((await request(docId, blockId, headers)).status).toBe(403)
  }
  for (const [doc, block] of [
    [docId, "bad"],
    ["bad", blockId],
    [docId, other],
    [other, blockId],
  ]) {
    expect((await request(doc, block)).status).toBe(404)
  }
  expect(pageRead).not.toHaveBeenCalled()
  expect(blockRead).not.toHaveBeenCalled()
})

it.each([{ id: other }, { in_trash: true }, { parent: { type: "data_source_id", data_source_id: TASKS_DS } }])(
  "rejects changed page %j",
  async change => {
    pageRead.mockResolvedValue({ ...page, ...change })
    expect((await request()).status).toBe(404)
    expect(blockRead).not.toHaveBeenCalled()
  },
)

it.each([
  { id: other },
  { in_trash: true },
  { archived: true },
  { type: "paragraph" },
  { parent: { type: "page_id", page_id: other } },
  { image: { type: "external", file } },
])("rejects a stale image mapping %j", async change => {
  blockRead.mockResolvedValue({ ...upload, ...change })
  expect((await request()).status).toBe(404)
  expect(get).not.toHaveBeenCalled()
})

it("checks nested parent ownership up to the doc", async () => {
  const nested = { ...upload, parent: { type: "block_id", block_id: other } }
  const toggle = { ...upload, id: other, type: "toggle", has_children: true }
  respond()
  blockRead.mockResolvedValueOnce(nested).mockResolvedValueOnce(toggle)
  expect((await request()).status).toBe(200)
  blockRead
    .mockResolvedValueOnce(nested)
    .mockResolvedValueOnce({ ...toggle, parent: { type: "page_id", page_id: other } })
  expect((await request()).status).toBe(404)
  expect(get).toHaveBeenCalledTimes(1)
})

it.each([
  [3, 200],
  [4, 404],
])("paces the page, image and up to three ancestors (depth %i)", async (depth, status) => {
  const parentAt = (level: number) =>
    level === depth ? upload.parent : { type: "block_id", block_id: String(level + 1).repeat(32) }
  blockRead.mockResolvedValueOnce({ ...upload, parent: parentAt(0) })
  for (let n = 1; n <= depth; n++) {
    blockRead.mockResolvedValueOnce({
      object: "block",
      id: String(n).repeat(32),
      type: "toggle",
      has_children: true,
      parent: parentAt(n),
    })
  }
  respond()
  expect((await request()).status).toBe(status)
  expect(paceBlockRead).toHaveBeenCalledTimes(5)
  expect(get).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
})

it.each(["column", "synced_block", "table", "child_page"])("rejects images moved into %s", async type => {
  blockRead
    .mockResolvedValueOnce({ ...upload, parent: { type: "block_id", block_id: other } })
    .mockResolvedValueOnce({ ...upload, id: other, type, has_children: true })
  expect((await request()).status).toBe(404)
  expect(get).not.toHaveBeenCalled()
})

it.each([
  "http://prod-files-secure.s3.us-west-2.amazonaws.com/x",
  "https://127.0.0.1/",
  "https://s3.us-west-2.amazonaws.com/other/x",
  "https://prod-files-secure.s3.us-west-2.amazonaws.com.example.org/x",
  "https://s3.us-west-2.amazonaws.com:9000/secure.notion-static.com/x",
  "https://user@s3.us-west-2.amazonaws.com/secure.notion-static.com/x",
  "bad url",
])("rejects storage URL %s", async url => {
  blockRead.mockResolvedValue({ ...upload, image: { type: "file", file: { ...file, url } } })
  expect((await request()).status).toBe(404)
  expect(get).not.toHaveBeenCalled()
})

it("rejects expired links, resolves again on reopen and sends no credentials or storage headers", async () => {
  blockRead.mockResolvedValueOnce({ ...upload, image: { type: "file", file: { ...file, expiry_time: "2020-01-01" } } })
  expect((await request()).status).toBe(404)
  expect(get).not.toHaveBeenCalled()
  respond()
  const r = await request()
  expect(r.status).toBe(200)
  expect(r.headers.get("content-type")).toBe("image/png")
  expect(r.headers.get("cache-control")).toContain("no-store")
  expect(r.headers.has("location")).toBe(false)
  expect(Buffer.from(await r.arrayBuffer())).toEqual(png)
  expect(get).toHaveBeenCalledWith(new URL(file.url), { signal: expect.any(AbortSignal) }, expect.any(Function))
})

it.each([
  [302, "image/png", [png], undefined],
  [403, "image/png", [png], undefined],
  [200, "image/svg+xml", [png], undefined],
  [200, "image/png", [Buffer.from("<svg/>")], undefined],
  [200, "image/jpeg", [png], undefined],
  [200, "image/png", [png], "12"],
  [200, "image/png", [png], String(MAX_IMAGE_BYTES + 1)],
  [200, "image/png", [png, Buffer.alloc(MAX_IMAGE_BYTES)], undefined],
] as const)(
  "rejects failed, redirected, mismatched and oversized downloads (case %#)",
  async (status, type, chunks, length) => {
    const stream = respond(status, type, [...chunks], length)
    const r = await request()
    expect(r.status).toBe(404)
    expect(await r.text()).toBe("")
    expect(get).toHaveBeenCalledTimes(1)
    expect(stream.destroyed).toBe(true)
  },
)

it.each([
  ["image/jpeg", "ffd8ff"],
  ["image/gif", "474946383961"],
  ["image/webp", "524946460000000057454250"],
])("accepts matching %s on the documented storage path", async (type, hex) => {
  const url = "https://s3.us-west-2.amazonaws.com/secure.notion-static.com/garden"
  blockRead.mockResolvedValue({ ...upload, image: { type: "file", file: { ...file, url } } })
  respond(200, type, [Buffer.from(hex, "hex")])
  expect((await request()).headers.get("content-type")).toBe(type)
})

it("stops cancelled reads and hides network errors", async () => {
  await request(docId, blockId, {}, AbortSignal.abort())
  expect(pageRead).not.toHaveBeenCalled()
  blockRead.mockRejectedValue(new Error(file.url))
  const r = await request()
  expect(r.status).toBe(404)
  expect(await r.text()).toBe("")
})

describe("HTML uploads", () => {
  const path = "/api/docs/" + docId + "/embeds/" + blockId
  const headers = { host: "127.0.0.1:4310", "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" }
  const frame = (overrides: Record<string, string> = {}, id = blockId, signal?: AbortSignal) =>
    preview(
      new Request("http://127.0.0.1:4310" + path.replace(blockId, id), {
        headers: { ...headers, ...overrides },
        signal,
      }),
      { params: Promise.resolve({ docId, blockId: id }) },
    )
  const signed = (offset = 0) => {
    const date = new Date(Date.now() + offset).toISOString().replace(/[-:]|\.\d{3}/g, "")
    const params = new URLSearchParams({
      "X-Amz-Date": date,
      "X-Amz-Expires": "3600",
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": "fiction",
      "X-Amz-Signature": "a".repeat(64),
      "X-Amz-SignedHeaders": "host",
    })
    return "https://prod-files-secure.s3.us-west-2.amazonaws.com/garden.htm?" + params
  }
  const embed = (url = signed()) => ({
    object: "block",
    type: "embed",
    id: blockId,
    parent: upload.parent,
    embed: { url },
  })
  const html = Buffer.from("<!doctype html><style>p{color:green}</style><p>Garden</p>")

  beforeEach(async () => {
    await openDoc([embed()])
    pageRead.mockClear()
    blockRead.mockResolvedValue(embed())
  })

  it("limits the preview list without exposing signed links or turning external embeds into frames", async () => {
    const entries = Array.from({ length: MAX_DOC_EMBEDS + 1 }, (_, i) => ({
      ...embed(),
      id: String(i).padStart(32, "0"),
    }))
    const doc = await openDoc([embed("https://example.org/a.html"), embed(signed().split("?")[0]), ...entries])
    expect(doc?.body.map(b => b.kind)).toEqual([
      "inNotion",
      "inNotion",
      ...Array(MAX_DOC_EMBEDS).fill("html"),
      "inNotion",
    ])
    expect(JSON.stringify(doc)).not.toMatch(/amazonaws|X-Amz|example.org|garden.htm/)
    expect((await frame({}, entries.at(-1)!.id)).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })

  it("requires a same-origin frame and a known embed pair before reading Notion", async () => {
    const blocked: Record<string, string>[] = [
      { host: "untrusted.test" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-dest": "document" },
      { "sec-fetch-dest": "" },
    ]
    for (const override of blocked) {
      expect((await frame(override)).status).toBe(403)
    }
    expect((await frame({}, other)).status).toBe(404)
    expect((await request()).status).toBe(404)
    expect(pageRead).not.toHaveBeenCalled()
  })

  it("uses the freshly retrieved URL, sandboxes the response and hides credentials", async () => {
    const fresh = signed(-10000)
    blockRead.mockResolvedValue(embed(fresh))
    respond(200, "text/html; charset=utf-8", [html])
    const r = await frame()
    expect(r.status).toBe(200)
    expect(get).toHaveBeenCalledWith(new URL(fresh), { signal: expect.any(AbortSignal) }, expect.any(Function))
    expect(r.headers.get("content-security-policy")?.split("; ")).toEqual(
      expect.arrayContaining([
        "sandbox",
        "script-src 'none'",
        "connect-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
        "default-src 'none'",
        "base-uri 'none'",
      ]),
    )
    expect(r.headers.get("cache-control")).toContain("no-store")
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8")
    const body = await r.text()
    expect(body).toContain("<p>Garden</p>")
    expect(body).not.toContain("X-Amz")
  })

  it("refuses a moved parent, replaced file, trashed page or expired signature", async () => {
    blockRead
      .mockResolvedValueOnce({ ...embed(), parent: { type: "block_id", block_id: other } })
      .mockResolvedValueOnce({
        ...upload,
        type: "toggle",
        has_children: true,
        id: other,
        parent: { type: "page_id", page_id: other },
      })
    expect((await frame()).status).toBe(404)
    for (const block of [
      upload,
      { ...embed(), id: other },
      { ...embed(), archived: true },
      embed(signed(-7200000)),
      embed(signed(7200000)),
      embed(signed().replace("garden.htm", "pond.html")),
      embed(signed().replace("amazonaws.com", "amazonaws.com.example.org")),
      embed(signed().replace("X-Amz-Signature", "unsigned")),
      embed(signed() + "&X-Amz-Expires=5"),
    ]) {
      blockRead.mockResolvedValueOnce(block)
      expect((await frame()).status).toBe(404)
    }
    pageRead.mockResolvedValue({ ...page, in_trash: true })
    expect((await frame()).status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })

  it("stops cancelled reads, rejects redirects, wrong MIME, invalid bytes and both size overflows", async () => {
    expect((await frame({}, blockId, AbortSignal.abort())).status).toBe(404)
    expect(pageRead).not.toHaveBeenCalled()
    for (const [status, mime, chunks, length] of [
      [302, "text/html", [html]],
      [403, "text/html", [html]],
      [200, "text/plain", [html]],
      [200, "text/html", [Buffer.from([255])]],
      [200, "text/html", [Buffer.from("<script>alert(1)</script>")]],
      [200, "text/html", [html], String(MAX_HTML_BYTES + 1)],
      [200, "text/html", [html, Buffer.alloc(MAX_HTML_BYTES)]],
    ] as const) {
      const stream = respond(status, mime, [...chunks], length)
      const r = await frame()
      expect(r.status).toBe(404)
      expect(await r.text()).toContain("Preview unavailable")
      expect(stream.destroyed).toBe(true)
    }
    expect(get).toHaveBeenCalledTimes(7)
  })

  it("sets a deadline on the storage request", async () => {
    const timeout = jest.spyOn(AbortSignal, "timeout")
    try {
      respond(200, "text/html", [html])
      await frame()
      expect(timeout).toHaveBeenCalledWith(20_000)
      expect(timeout).toHaveBeenCalledWith(2000)
    } finally {
      timeout.mockRestore()
    }
  })

  const parsePreview = (html: string) => staticPreview(Buffer.from(html), new AbortController().signal)

  it("can stop busy workers while the server keeps responding and recovers every slot", async () => {
    const controller = new AbortController()
    let jobs: Promise<string | null>[]
    mockWorkers.stuck = true
    try {
      jobs = Array.from({ length: MAX_DOC_EMBEDS }, () => staticPreview(Buffer.from(html), controller.signal))
    } finally {
      mockWorkers.stuck = false
    }
    expect(mockWorkers.started).toHaveLength(MAX_DOC_EMBEDS)
    await Promise.all(mockWorkers.started.map(worker => once(worker, "online")))
    controller.abort()
    expect(await Promise.all(jobs)).toEqual(Array(MAX_DOC_EMBEDS).fill(null))
    expect(mockWorkers.started.map(worker => worker.threadId)).toEqual(Array(MAX_DOC_EMBEDS).fill(-1))
    const next = Array.from({ length: MAX_DOC_EMBEDS }, () => parsePreview("<p>Next</p>"))
    for (const result of await Promise.all(next)) expect(result).toContain("<p>Next</p>")
  })

  it("limits simultaneous workers and releases every slot after cancellation", async () => {
    const controller = new AbortController()
    const html = Buffer.from("<p>Plant</p>")
    const jobs = Array.from({ length: MAX_DOC_EMBEDS }, () => staticPreview(html, controller.signal))
    expect(await parsePreview("<p>Excess</p>")).toBeNull()
    controller.abort()
    expect(await Promise.all(jobs)).toEqual(Array(MAX_DOC_EMBEDS).fill(null))
    expect(await parsePreview("<p>Plant</p>")).toContain("<p>Plant</p>")
  })

  it("drops SVG styles without losing the diagram or the surrounding HTML", async () => {
    const result = await parsePreview(
      "<style>p{color:green}</style><p>Garden</p><svg><style>rect{fill:red}</style><rect width='12'/></svg>",
    )
    expect(result).toContain("<style>p{color:green}</style>")
    expect(result).toContain("<p>Garden</p>")
    expect(result).toContain('<svg><rect width="12"></rect></svg>')
    expect(result).not.toContain("fill:red")
  })

  it.each([
    "<ScRiPt src=/api></script>",
    "<svg onload='x()'></svg>",
    "<img oNerror=x>",
    "<svg><script/></svg>",
    "<div>".repeat(110),
  ])("rejects active or too deeply nested HTML %#", async markup => {
    expect(await parsePreview("<p>Garden</p>" + markup)).toBeNull()
  })
  it("rebuilds static markup with styles and local assets, stripping navigation, refresh, forms and hints", async () => {
    const data = "data:image/png;base64," + "A".repeat(620000)
    const result = await parsePreview(
      '<meta http-equiv=refresh content="0;url=/api"><base href="/api"><link rel=preconnect href="/api">' +
        '<style>p{color:green}</style><style>body{margin:0}</style><p style="color:teal">Plant</p>' +
        '<a href="/api" ping="/api" target="_top">Go</a><form action="/api"><input></form>' +
        '<iframe src="/api"></iframe><object data="/api"></object><img src="/api"><img src="' +
        data +
        '">' +
        '<svg><a href="/api"><text>Plot</text></a><image xlink:href="' +
        data +
        '"/><animate attributeName="href"/></svg>',
    )
    expect(result).not.toMatch(/\/api|<meta|<link|<form|<input|<iframe|<object|<animate|target=/)
    expect(result).toContain("<a>Go</a>")
    expect(result).toContain('<p style="color:teal">Plant</p>')
    expect(result?.match(/<style>/g)).toHaveLength(2)
    expect(result?.match(/data:image\/png/g)).toHaveLength(2)
  })
})
