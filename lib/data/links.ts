// Links to a page in Notion, built from the page ID the data layer already has (no request).
// Used by the Copy link buttons; pure, so both builds can import it.

const NOTION_PAGE = "https://app.notion.com/p/"

/** The Notion URL of a page (project, task or doc). IDs are accepted with or without dashes. */
export function notionPageUrl(id: string): string {
  return NOTION_PAGE + id.replaceAll("-", "").toLowerCase()
}

/** Hosts of Notion's own page links (app links, old notion.so links and their www forms). */
const NOTION_HOSTS = new Set(["app.notion.com", "notion.com", "www.notion.com", "notion.so", "www.notion.so"])

/**
 * The page a Notion link points at, as a compact ID (32 hex digits, lowercase), or null for any
 * other link. Notion writes the ID at the end of the path: `/p/<id>`, `/<id>`, or
 * `/<workspace>/<Page-title>-<id>`, with or without dashes; a query (`?pvs=…`) doesn't change the
 * page. A link to a block in the page (`#<block id>`) gives null too: the app can't scroll to a
 * block, so that link stays one to Notion, which can.
 */
export function notionPageIdOf(href: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || !NOTION_HOSTS.has(url.hostname) || url.hash !== "") return null
  const last = url.pathname.split("/").at(-1) ?? ""
  const match = /(?:^|-)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(last)
  return match ? match[1].replaceAll("-", "").toLowerCase() : null
}
