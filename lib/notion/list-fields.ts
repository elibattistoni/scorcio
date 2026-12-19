import "server-only"
import type { Task, TaskField } from "@/lib/data/types"
import type { PageLike, Property } from "./workspace"

// These properties already feed dedicated columns or other parts of the task row.
const reserved = new Set([
  "Name",
  "Project",
  "Status",
  "Type",
  "Priority",
  "Release",
  "Tags",
  "Start",
  "Completed",
  "Due",
  "Branch",
  "PR link",
  "Estimate (h)",
  "Time spent",
  "Time spent (min)",
  "Time log",
  "Parent task",
  "Sub-tasks",
  "Blocked by",
  "Blocking",
  "Created",
  "Last edited",
])

// undefined means unsupported. Empty values still identify available fields.
// Only plain display text leaves this module, including for URLs and rich text.
function display(p: Property): string | undefined {
  switch (p.type) {
    case "checkbox":
      return typeof p.checkbox === "boolean" ? (p.checkbox ? "Yes" : "No") : ""
    case "number":
      return Number.isFinite(p.number) ? String(p.number) : ""
    case "date":
      return p.date?.start ?? ""
    case "select":
      return p.select?.name ?? ""
    case "multi_select":
      return p.multi_select?.map(item => item.name).join(", ") ?? ""
    case "rich_text":
      return p.rich_text?.map(item => item.plain_text).join("") ?? ""
    case "url":
      return p.url ?? ""
    default:
      return undefined
  }
}

/** Discover from the same Tasks query, including properties absent from its first row. */
export function listFields(pages: PageLike[]) {
  // A full read and a delta can enumerate the same schema in different orders.
  // Choose the same IDs before projecting any row, even across query pages.
  const candidates = new Map<string, TaskField>()
  for (const { properties } of pages) {
    for (const [label, p] of Object.entries(properties)) {
      if (reserved.has(label) || !label.trim() || !p.id || p.id.length > 128 || !/^[!-~]+$/.test(p.id)) continue
      if (candidates.has(p.id) || typeof display(p) !== "string") continue
      candidates.set(p.id, { id: `field:${p.type}:${encodeURIComponent(p.id)}`, label: label.slice(0, 100) })
    }
  }
  const fields = new Map(
    [...candidates.keys()]
      .sort()
      .slice(0, 32)
      .map(key => [key, candidates.get(key)!]),
  )
  const values = pages.map(({ properties }) => {
    const row: NonNullable<Task["fieldValues"]> = {}
    for (const [label, p] of Object.entries(properties)) {
      const field = p.id && fields.get(p.id)
      if (!field || reserved.has(label) || !label.trim() || !field.id.startsWith(`field:${p.type}:`)) continue
      const value = display(p)
      if (typeof value === "string" && value) row[field.id] = value.length > 256 ? value.slice(0, 255) + "…" : value
    }
    return row
  })
  return { taskFields: [...fields.values()], values }
}
