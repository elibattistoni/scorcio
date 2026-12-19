import "server-only"
import { wasDocImage } from "./content"
import { liveDocBlock, readUpload } from "./doc-upload.local"
import { storageUrl } from "./storage.local"

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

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

export async function loadDocImage(docId: string, blockId: string, signal: AbortSignal) {
  if (!wasDocImage(docId, blockId)) return null
  const block = await liveDocBlock(docId, blockId, signal)
  if (block?.type !== "image" || block.image.type !== "file") return null
  const file = block.image.file
  if (!(Date.parse(file.expiry_time) > Date.now())) return null
  const url = storageUrl(file.url)
  if (!url) return null
  const image = await readUpload(url, signal, ["image/png", "image/jpeg", "image/webp", "image/gif"], MAX_IMAGE_BYTES)
  return image && matchesType(image.type, image.data) ? image : null
}
