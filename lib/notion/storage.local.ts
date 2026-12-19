import "server-only"

// Notion's current upload bucket and the path-style bucket in its file reference.
// Never follow an external block, arbitrary S3 bucket or redirect.
export function storageUrl(raw: string): URL | null {
  if (!URL.canParse(raw)) return null
  const url = new URL(raw)
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null
  if (url.hostname === "prod-files-secure.s3.us-west-2.amazonaws.com") return url
  if (url.hostname === "s3.us-west-2.amazonaws.com" && url.pathname.startsWith("/secure.notion-static.com/")) return url
  return null
}

// Unlike image.file, embed.url has no separate expiry_time. S3 verifies the signature.
// Check its shape and signed time window here before issuing a GET.
export function htmlUpload(raw: unknown): URL | null {
  if (typeof raw !== "string") return null
  const url = storageUrl(raw)
  if (!url || !/\.html?$/i.test(url.pathname)) return null
  const query = url.searchParams
  if (
    new Set(query.keys()).size !== query.size ||
    query.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" ||
    !/^[a-f0-9]{64}$/i.test(query.get("X-Amz-Signature") ?? "") ||
    !query.get("X-Amz-Credential") ||
    query.get("X-Amz-SignedHeaders") !== "host"
  )
    return null
  const date = query.get("X-Amz-Date") ?? ""
  const expires = Number(query.get("X-Amz-Expires"))
  if (!/^\d{8}T\d{6}Z$/.test(date) || !Number.isInteger(expires) || expires < 1 || expires > 604800) return null
  const start = Date.parse(date.replace(/^(....)(..)(..)T(..)(..)(..)Z$/, "$1-$2-$3T$4:$5:$6Z"))
  const now = Date.now()
  return start <= now + 60_000 && now < start + expires * 1000 ? url : null
}
