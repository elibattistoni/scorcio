import "server-only"
import { get } from "node:https"
import type { IncomingMessage } from "node:http"
import { isFullBlock, isFullPage } from "@notionhq/client"
import { readWithNotion } from "./client"
import { isDocPage, MAX_DEPTH, readsChildren } from "./content"
import { compactId, isCompactId } from "./ids"
import { paceBlockRead } from "./pacing"
import { withReadSignal } from "./read-signal"

// Use a fresh GET without the SDK's authorization, Next fetch logging/cache or automatic redirects.
function download(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    get(url, { signal }, resolve).on("error", reject)
  })
}

export async function readUpload(url: URL, signal: AbortSignal, types: string[], maxBytes: number) {
  signal.throwIfAborted()
  const response = await download(url, signal)
  try {
    const type = response.headers["content-type"]?.split(";")[0].trim().toLowerCase()
    const length = response.headers["content-length"]
    if (
      response.statusCode !== 200 ||
      !type ||
      !types.includes(type) ||
      response.headers["content-encoding"] ||
      (length !== undefined && !(Number(length) <= maxBytes))
    )
      return null
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > maxBytes) return null
      chunks.push(chunk)
    }
    const data = Buffer.concat(chunks)
    if (length !== undefined && size !== Number(length)) return null
    signal.throwIfAborted()
    return { type, data }
  } finally {
    response.destroy()
  }
}

export async function liveDocBlock(docId: string, blockId: string, signal: AbortSignal) {
  if (!isCompactId(docId) || !isCompactId(blockId)) return null
  return withReadSignal(signal, () =>
    readWithNotion(async notion => {
      const page = await paceBlockRead(() => notion.pages.retrieve({ page_id: docId }), signal)
      if (!isFullPage(page) || compactId(page.id) !== docId || !isDocPage(page)) return null
      const readBlock = (id: string) =>
        paceBlockRead(async () => {
          const block = await notion.blocks.retrieve({ block_id: id })
          return isFullBlock(block) && compactId(block.id) === id && !block.in_trash && !block.archived ? block : null
        }, signal)
      const block = await readBlock(blockId)
      if (block?.type !== "image" && block?.type !== "embed") return null
      // Nested uploads can move with their entire list or toggle. Check every live parent.
      let parent = block.parent
      for (let depth = 0; parent.type === "block_id" && depth < MAX_DEPTH; depth++) {
        const ancestor = await readBlock(compactId(parent.block_id))
        // The reader only draws rows inside tables, never uploads.
        if (!ancestor || ancestor.type === "table" || !readsChildren(ancestor)) return null
        parent = ancestor.parent
      }
      if (parent.type !== "page_id" || compactId(parent.page_id) !== docId) return null
      return block
    }),
  )
}
