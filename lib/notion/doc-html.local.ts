import "server-only"
import { join } from "node:path"
import { Worker } from "node:worker_threads"
import { docEmbedPath, MAX_DOC_EMBEDS } from "./content"
import { liveDocBlock, readUpload } from "./doc-upload.local"
import { htmlUpload } from "./storage.local"

export const MAX_HTML_BYTES = 2 * 1024 * 1024

// Even a small document can take a long time in a synchronous parser. Keep it off
// the server thread and hold the slot until the worker has actually stopped.
let active = 0

export async function staticPreview(data: Buffer, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || active >= MAX_DOC_EMBEDS) return null
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(2000)])
  const worker = new Worker(join(process.cwd(), "lib/notion/html-worker.local.ts"), {
    // Turbopack spreads workerData to add its globals. Keep the byte array intact inside it.
    workerData: { data },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 64 },
  })
  active++
  try {
    return await new Promise<string | null>(resolve => {
      const stop = () => resolve(null)
      deadline.addEventListener("abort", stop, { once: true })
      worker.once("error", stop)
      worker.once("exit", () => {
        deadline.removeEventListener("abort", stop)
        stop()
      })
      worker.once("message", html => resolve(!deadline.aborted && typeof html === "string" ? html : null))
    })
  } finally {
    await worker.terminate()
    active--
  }
}

export async function loadDocHtml(docId: string, blockId: string, signal: AbortSignal) {
  const path = docEmbedPath(docId, blockId)
  if (!path) return null
  const block = await liveDocBlock(docId, blockId, signal)
  if (block?.type !== "embed") return null
  const url = htmlUpload(block.embed.url)
  if (!url || url.origin + url.pathname !== path) return null
  const file = await readUpload(url, signal, ["text/html"], MAX_HTML_BYTES)
  return file && staticPreview(file.data, signal)
}
