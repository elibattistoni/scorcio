/** Versioned, local-only List settings. Unknown fields never reach the grid. */
export const COLUMNS = [
  { id: "type", label: "Type", width: 48 },
  { id: "dependencies", label: "Dependencies", width: 104 },
  { id: "spent", label: "Time spent", width: 76 },
  { id: "due", label: "Due", width: 76 },
  { id: "created", label: "Created", width: 76 },
  { id: "start", label: "Started", width: 76 },
  { id: "completed", label: "Done", width: 76 },
  { id: "priority", label: "Priority", width: 56 },
  { id: "release", label: "Release", width: 100 },
  { id: "tags", label: "Tags", width: 120 },
  { id: "lastEdited", label: "Last edited", width: 100 },
  { id: "branch", label: "Branch", width: 160 },
  { id: "prLink", label: "PR link", width: 160 },
  { id: "parent", label: "Parent task", width: 180 },
  { id: "subtasks", label: "Subtasks", width: 180 },
  { id: "blockedBy", label: "Blocked by", width: 180 },
  { id: "blocking", label: "Blocking", width: 180 },
  { id: "estimate", label: "Estimate (h)", width: 100 },
] as const
export type ColumnId = (typeof COLUMNS)[number]["id"]
export interface ColumnSettings {
  order: ColumnId[]
  visible: ColumnId[]
  widths: Partial<Record<ColumnId, number>>
}
export const DEFAULT_COLUMNS: ColumnSettings = {
  order: COLUMNS.map(c => c.id),
  visible: COLUMNS.slice(0, 8).map(c => c.id),
  widths: {},
}
export const COLUMN_STORAGE_KEY = "scorcio:list-columns:v1"
export const clampWidth = (width: number) => Math.round(Math.max(40, Math.min(640, width)))
export function normalizeColumns(value: unknown): ColumnSettings {
  if (!value || typeof value !== "object") return DEFAULT_COLUMNS
  const v = value as Partial<ColumnSettings>
  const ids = (a: unknown): ColumnId[] =>
    Array.isArray(a) ? [...new Set(a.filter((id): id is ColumnId => COLUMNS.some(c => c.id === id)))] : []
  const order = ids(v.order)
  const widths: ColumnSettings["widths"] = {}
  for (const c of COLUMNS) {
    const w = v.widths?.[c.id]
    if (typeof w === "number" && Number.isFinite(w)) widths[c.id] = clampWidth(w)
  }
  return {
    order: [...order, ...DEFAULT_COLUMNS.order.filter(id => !order.includes(id))],
    visible: Array.isArray(v.visible) ? ids(v.visible) : DEFAULT_COLUMNS.visible,
    widths,
  }
}
export interface ColumnStore {
  version: 1
  global: ColumnSettings
  projects: Record<string, ColumnSettings>
}
export function readColumns(raw: string | null): ColumnStore {
  const empty: ColumnStore = { version: 1, global: DEFAULT_COLUMNS, projects: {} }
  try {
    const data = JSON.parse(raw ?? "null")
    if (data?.version !== 1) return empty
    const projects: Record<string, ColumnSettings> = Object.create(null)
    if (data.projects && typeof data.projects === "object" && !Array.isArray(data.projects)) {
      for (const [id, settings] of Object.entries(data.projects)) projects[id] = normalizeColumns(settings)
    }
    return { version: 1, global: normalizeColumns(data.global), projects }
  } catch {
    return empty
  }
}

/** The same effective order drives the menu, drag targets, headings and cells. */
export function columnLayout(settings: ColumnSettings, available: number) {
  const narrowWidths: Partial<Record<ColumnId, number>> = {
    type: 40,
    dependencies: 92,
    spent: 60,
    due: 64,
    created: 64,
    start: 64,
    completed: 64,
    priority: 52,
  }
  const desktopWidth = (id: ColumnId) =>
    settings.widths[id] ?? (available < 800 ? narrowWidths[id] : undefined) ?? COLUMNS.find(c => c.id === id)!.width
  const desktopTotal = settings.visible.reduce((sum, id) => sum + desktopWidth(id), 44)
  const compact = available < Math.max(704, desktopTotal + 144)
  const order =
    compact && settings.order.join() === DEFAULT_COLUMNS.order.join()
      ? ["due" as ColumnId, ...settings.order.filter(id => id !== "due")]
      : settings.order
  const columns = order.filter(id => settings.visible.includes(id))
  const widths = columns.map(id => settings.widths[id] ?? (compact ? 120 : desktopWidth(id)))
  const total = widths.reduce((a, b) => a + b, 44)
  const nameWidth = Math.max(140, available - Math.min(total, available < 432 ? 120 : available < 560 ? 240 : 360))
  return { compact, order, columns, widths, nameWidth }
}
