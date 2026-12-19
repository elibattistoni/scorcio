/** @jest-environment node */
import { get } from "node:https"
import { Readable } from "node:stream"
import { GET } from "@/app/api/docs/[docId]/images/[blockId]/route.local"
import { readWithNotion } from "@/lib/notion/client"
import { DocCache, loadDocContent, MAX_DOC_IMAGES, wasDocImage } from "@/lib/notion/content"
import { MAX_IMAGE_BYTES } from "@/lib/notion/doc-image.local"
import { paceBlockRead } from "@/lib/notion/pacing"
import { DOCUMENTS_DS, TASKS_DS } from "@/lib/notion/ids"

jest.mock("node:https", () => ({ get: jest.fn() }))
jest.mock("@/lib/notion/client", () => ({ readWithNotion: jest.fn() }))
jest.mock("@/lib/notion/pacing", () => ({ paceBlockRead: jest.fn() }))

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
