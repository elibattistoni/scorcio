import "server-only"
import { get } from "node:https"
import type { IncomingMessage } from "node:http"
import { isFullBlock, isFullPage } from "@notionhq/client"
import { readWithNotion } from "./client"
import { isDocPage, MAX_DEPTH, readsChildren, wasDocImage } from "./content"
import { compactId, isCompactId } from "./ids"
import { paceBlockRead } from "./pacing"
import { withReadSignal } from "./read-signal"

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

// Notion's current upload bucket and the path-style bucket in its file reference.
// Never follow an external block, arbitrary S3 bucket or redirect.
function storageUrl(file: { url: string; expiry_time: string }): URL | null {
  if (!(Date.parse(file.expiry_time) > Date.now())) return null
  const url = new URL(file.url)
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null
  if (url.hostname === "prod-files-secure.s3.us-west-2.amazonaws.com") return url
  if (url.hostname === "s3.us-west-2.amazonaws.com" && url.pathname.startsWith("/secure.notion-static.com/")) return url
  return null
}

// Use a fresh GET without the SDK's authorization, Next fetch logging/cache or automatic redirects.
function download(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    get(url, { signal }, resolve).on("error", reject)
  })
}

function matchesType(type: string, data: Buffer): boolean {
  switch (type) {
    case "image/png":
      return data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    case "image/jpeg":
      return data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
    case "image/gif":
      return ["GIF87a", "GIF89a"].includes(data.toString("latin1", 0, 6))
    case "image/webp":
      return data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP"
    default:
      return false
  }
}

async function readImage(response: IncomingMessage) {
  try {
    const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase()
    const length = response.headers["content-length"]
    if (
      response.statusCode !== 200 ||
      !type ||
      !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(type) ||
      response.headers["content-encoding"] ||
      (length !== undefined && !(Number(length) <= MAX_IMAGE_BYTES))
    )
      return null
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > MAX_IMAGE_BYTES) return null
      chunks.push(chunk)
    }
    const data = Buffer.concat(chunks)
    if ((length !== undefined && size !== Number(length)) || !matchesType(type, data)) return null
    return { type, data }
  } finally {
    response.destroy()
  }
}

export async function loadDocImage(docId: string, blockId: string, signal: AbortSignal) {
  if (!isCompactId(docId) || !isCompactId(blockId) || !wasDocImage(docId, blockId)) return null
  const url = await withReadSignal(signal, () =>
    readWithNotion(async notion => {
      const page = await paceBlockRead(() => notion.pages.retrieve({ page_id: docId }), signal)
      if (!isFullPage(page) || compactId(page.id) !== docId || !isDocPage(page)) return null
      const readBlock = (id: string) =>
        paceBlockRead(async () => {
          const block = await notion.blocks.retrieve({ block_id: id })
          return isFullBlock(block) && compactId(block.id) === id && !block.in_trash && !block.archived ? block : null
        }, signal)
      const image = await readBlock(blockId)
      if (image?.type !== "image" || image.image.type !== "file") return null
      // Nested uploads can move with their entire list or toggle. Check every live parent.
      let parent = image.parent
      for (let depth = 0; parent.type === "block_id" && depth < MAX_DEPTH; depth++) {
        const ancestor = await readBlock(compactId(parent.block_id))
        // The reader only draws rows inside tables, never image children.
        if (!ancestor || ancestor.type === "table" || !readsChildren(ancestor)) return null
        parent = ancestor.parent
      }
      if (parent.type !== "page_id" || compactId(parent.page_id) !== docId) return null
      return storageUrl(image.image.file)
    }),
  )
  if (!url || signal.aborted) return null
  return readImage(await download(url, signal))
}
