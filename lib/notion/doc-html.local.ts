import "server-only"
import { parse, serialize, type DefaultTreeAdapterTypes as Tree } from "parse5"
import { docEmbedPath } from "./content"
import { liveDocBlock, readUpload } from "./doc-upload.local"
import { htmlUpload } from "./storage.local"

export const MAX_HTML_BYTES = 2 * 1024 * 1024

// Sandbox alone still permits navigating the frame itself. Only serialize static elements,
// never active links, refresh directives, resource hints, form controls or nested contexts.
const tags = new Set(
  (
    "html head body style title main article section nav aside header footer address div span p br hr " +
    "h1 h2 h3 h4 h5 h6 hgroup figure figcaption picture img a ul ol li dl dt dd blockquote pre code " +
    "strong em b i s u small mark sub sup abbr time ins del cite q kbd samp var bdi bdo wbr ruby rt rp " +
    "table thead tbody tfoot tr td th colgroup col caption details summary progress meter " +
    "svg image g path rect circle ellipse line polyline polygon text tspan defs clipPath linearGradient radialGradient stop mask desc"
  ).split(" "),
)
const attributes = new Set(
  (
    "class id style title lang dir role hidden alt width height colspan rowspan scope start open " +
    "viewBox preserveAspectRatio d points x y dx dy x1 x2 y1 y2 r rx ry cx cy fill fill-rule fill-opacity " +
    "stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-opacity opacity transform " +
    "font-size font-weight font-family text-anchor clip-path clip-rule offset stop-color stop-opacity"
  ).split(" "),
)

export function staticPreview(data: Buffer): string | null {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(data)
  // Bound parser work separately from bytes (an upload can be mostly inline image data).
  if (!/<[a-z]/i.test(source) || source.includes("\0") || source.split("<", 20_001).length > 20_000) return null
  const doc = parse(source, { scriptingEnabled: false })
  let hasContent = false
  function clean(parent: Tree.ParentNode, depth: number): boolean {
    if (depth > 100) return false
    const children: Tree.ChildNode[] = []
    for (const node of parent.childNodes) {
      if (!("tagName" in node)) {
        if (node.nodeName === "#text") {
          if (node.value.trim() && parent.nodeName !== "style" && parent.nodeName !== "title") hasContent = true
          children.push(node)
        }
        continue
      }
      const tag = node.tagName
      if (tag === "script" || node.attrs.some(attr => /^on/i.test(attr.name))) return false
      if (!tags.has(tag)) continue
      // Only HTML style is raw text. Never move foreign markup into that parsing context.
      if (
        tag === "style" &&
        (node.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
          node.childNodes.some(child => !("value" in child) || /<\/style/i.test(child.value)))
      )
        return false
      const imageSource = tag === "img" ? "src" : tag === "image" ? "href" : null
      node.attrs = node.attrs.filter(({ name, value, namespace }) => {
        if (name === imageSource) return /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(value)
        if (namespace) return false
        return attributes.has(name) || /^aria-[a-z]+$/.test(name)
      })
      if (imageSource && !node.attrs.some(a => a.name === imageSource)) continue
      if (tag === "img" || tag === "svg") hasContent = true
      if (!clean(node, depth + 1)) return false
      children.push(node)
    }
    parent.childNodes = children
    return true
  }
  if (!clean(doc, 0) || !hasContent) return null
  return "<!doctype html>" + serialize(doc)
}

export async function loadDocHtml(docId: string, blockId: string, signal: AbortSignal) {
  const path = docEmbedPath(docId, blockId)
  if (!path) return null
  const block = await liveDocBlock(docId, blockId, signal)
  if (block?.type !== "embed") return null
  const url = htmlUpload(block.embed.url)
  if (!url || url.origin + url.pathname !== path) return null
  const file = await readUpload(url, signal, ["text/html"], MAX_HTML_BYTES)
  return file && staticPreview(file.data)
}
