import type { TaskField } from "./types"

/** Versioned, local-only List settings. Unknown fields never reach the grid. */
export const COLUMNS = [
  { id: "type", label: "Type", width: 48 },
  { id: "dependencies", label: "Dependencies", width: 104 },
  { id: "spent", label: "Time spent", width: 76 },
  { id: "created", label: "Created", width: 88 },
  { id: "start", label: "Started", width: 88 },
  { id: "due", label: "Due", width: 88 },
  { id: "completed", label: "Done", width: 88 },
  { id: "priority", label: "Priority", width: 64 },
  { id: "release", label: "Release", width: 100 },
  { id: "tags", label: "Tags", width: 120 },
  { id: "lastEdited", label: "Last edited", width: 100 },
  { id: "branch", label: "Branch", width: 160 },
  { id: "prLink", label: "PR link", width: 160 },
  { id: "parent", label: "Parent task", width: 180 },
  { id: "subtasks", label: "Subtasks", width: 180 },
  { id: "blockedBy", label: "Blocked by", width: 180 },
  { id: "blocking", label: "Blocking", width: 180 },
  { id: "estimate", label: "Estimate", width: 100 },
] as const
export type BuiltinId = (typeof COLUMNS)[number]["id"]
export type ColumnId = BuiltinId | TaskField["id"]
function isColumnId(id: unknown): id is ColumnId {
  return typeof id === "string" && (COLUMNS.some(c => c.id === id) || /^field:[a-z_]+:[\w.!~*'()%-]{1,384}$/.test(id))
}
export interface ColumnSettings {
  taskWidth?: number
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
  const ids = (a: unknown): ColumnId[] => (Array.isArray(a) ? [...new Set(a.filter(isColumnId))] : [])
  const order = ids(v.order)
  const widths: ColumnSettings["widths"] = {}
  for (const [id, w] of Object.entries(v.widths ?? {})) {
    if (isColumnId(id) && typeof w === "number" && Number.isFinite(w)) widths[id] = clampWidth(w)
  }
  return {
    ...(typeof v.taskWidth === "number" && Number.isFinite(v.taskWidth)
      ? { taskWidth: Math.max(140, Math.round(v.taskWidth)) }
      : {}),
    order: [...order, ...DEFAULT_COLUMNS.order.filter(id => !order.includes(id))],
    visible: Array.isArray(v.visible) ? ids(v.visible) : DEFAULT_COLUMNS.visible,
    widths,
  }
}
export interface NamedLayout {
  name: string
  settings: ColumnSettings
}
function starter(name: string, visible: BuiltinId[]): NamedLayout {
  return { name, settings: { ...DEFAULT_COLUMNS, visible } }
}
export const STARTERS = [
  { name: "Standard", settings: DEFAULT_COLUMNS },
  starter("Compact", ["due", "priority"]),
  starter("Development", ["type", "dependencies", "priority", "release", "branch", "prLink"]),
  starter("Time tracking", ["spent", "start", "completed", "estimate"]),
  starter("Planning", ["dependencies", "due", "priority", "release", "estimate"]),
]

/** Discovery appends hidden fields to old layouts. That alone doesn't mean the user edited them. */
export function matchesLayout(a: ColumnSettings, b: ColumnSettings) {
  const fullOrder = (first: ColumnSettings, second: ColumnSettings) => [
    ...first.order,
    ...second.order.filter(id => !first.order.includes(id)),
  ]
  const order = fullOrder(b, a)
  return (
    a.taskWidth === b.taskWidth &&
    a.visible.length === b.visible.length &&
    a.visible.every(id => b.visible.includes(id)) &&
    fullOrder(a, b).every((id, i) => order[i] === id) &&
    Object.keys(a.widths).length === Object.keys(b.widths).length &&
    Object.entries(a.widths).every(([id, width]) => b.widths[id as ColumnId] === width)
  )
}

export function validName(name: string, layouts: NamedLayout[]) {
  return (
    name.length > 0 &&
    name.length <= 60 &&
    ![...STARTERS, ...layouts].some(l => l.name.toLowerCase() === name.toLowerCase())
  )
}
function readLayouts(value: unknown): NamedLayout[] {
  const layouts: NamedLayout[] = []
  if (Array.isArray(value)) {
    for (const entry of value) {
      const name = typeof entry?.name === "string" ? entry.name.trim() : ""
      if (validName(name, layouts) && Array.isArray(entry.settings?.visible))
        layouts.push({ name, settings: normalizeColumns(entry.settings) })
    }
  }
  return layouts
}

export interface ColumnStore {
  layouts: NamedLayout[]
  version: 1
  standardRevision: 2
  global: ColumnSettings
  projects: Record<string, ColumnSettings>
}
export function readColumns(raw: string | null): ColumnStore {
  const empty: ColumnStore = { version: 1, standardRevision: 2, global: DEFAULT_COLUMNS, projects: {}, layouts: [] }
  try {
    const data = JSON.parse(raw ?? "null")
    if (data?.version !== 1) return empty
    // A v1 store includes Standard even when only a different project's layout was edited.
    // Upgrade only its exact old signature. On the next save, mark the store so an intentional
    // return to the old order (including applying a named snapshot) survives every reload.
    const layouts = readLayouts(data.layouts)
    const previous = ["type", "dependencies", "spent", "due", "created", "start", "completed", "priority"]
    function readActive(value: unknown) {
      const settings = normalizeColumns(value)
      if (
        data.standardRevision === undefined &&
        settings.visible.length === previous.length &&
        previous.every((id, i) => settings.visible[i] === id && settings.order[i] === id) &&
        DEFAULT_COLUMNS.order.slice(previous.length).every((id, i) => settings.order[i + previous.length] === id) &&
        settings.taskWidth === undefined &&
        !Object.keys(settings.widths).length &&
        !layouts.some(layout => matchesLayout(settings, layout.settings))
      ) {
        return { ...DEFAULT_COLUMNS, order: [...DEFAULT_COLUMNS.order, ...settings.order.slice(COLUMNS.length)] }
      }
      return settings
    }
    const projects: Record<string, ColumnSettings> = Object.create(null)
    if (data.projects && typeof data.projects === "object" && !Array.isArray(data.projects)) {
      for (const [id, settings] of Object.entries(data.projects)) projects[id] = readActive(settings)
    }
    return { ...empty, global: readActive(data.global), projects, layouts }
  } catch {
    return empty
  }
}

/** The same effective order drives the menu, drag targets, headings and cells. */
export function columnLayout(settings: ColumnSettings, available: number, fields: TaskField[] = []) {
  const catalog = new Map<ColumnId, { label: string; width: number }>(COLUMNS.map(c => [c.id, c]))
  for (const field of fields) {
    if (field.id.startsWith("field:") && isColumnId(field.id)) {
      const label = COLUMNS.some(c => c.label === field.label) ? field.label + " (Notion)" : field.label
      catalog.set(field.id, { label, width: 140 })
    }
  }
  // Keep unavailable IDs in storage, but never let them contribute widths or grid tracks.
  const order = settings.order.filter(id => catalog.has(id))
  for (const id of catalog.keys()) if (!order.includes(id)) order.push(id)
  const visible = new Set(settings.visible)
  // Reserve the nested branch (82px), the longest pill and gap (105px), and ~80px of name.
  // Keep the four date defaults at 88px even when other fields shrink, to fit a four-digit year.
  const minAutoTask = 268
  const narrowWidths: Partial<Record<ColumnId, number>> = {
    dependencies: 102,
    spent: 52,
    priority: 62,
  }
  const desktopWidth = (id: ColumnId) =>
    settings.widths[id] ?? (available < 800 ? narrowWidths[id] : undefined) ?? catalog.get(id)!.width
  const columns = order.filter(id => visible.has(id))
  const desktopTotal = columns.reduce((sum, id) => sum + desktopWidth(id), 44)
  const compact = available < Math.max(704, desktopTotal + minAutoTask)
  const widths = columns.map(id => settings.widths[id] ?? (compact ? 120 : desktopWidth(id)))
  const total = widths.reduce((a, b) => a + b, 44)
  // Clamp only the displayed width. A narrow window must not overwrite a wider saved preference.
  const maxName = Math.max(140, Math.floor(available) - (columns.length ? 104 : 44))
  const auto = compact
    ? Math.min(
        maxName,
        Math.max(minAutoTask, available - Math.min(total, available < 432 ? 120 : available < 560 ? 240 : 360)),
      )
    : available - total
  const nameWidth = settings.taskWidth === undefined ? Math.round(auto) : Math.min(maxName, settings.taskWidth)
  const pinned = compact || settings.taskWidth !== undefined
  return { compact, pinned, order, columns, widths, nameWidth, maxName, catalog }
}
