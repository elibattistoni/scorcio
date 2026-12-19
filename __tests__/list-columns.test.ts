import {
  COLUMNS,
  DEFAULT_COLUMNS,
  columnLayout,
  matchesLayout,
  normalizeColumns,
  readColumns,
} from "@/lib/data/list-columns"

describe("local List settings", () => {
  it("fits the default headings and touch dividers at the desktop threshold without overriding saved widths", () => {
    const layout = columnLayout(DEFAULT_COLUMNS, 704)
    expect(layout.compact).toBe(false)
    expect(layout.nameWidth).toBe(144)
    expect(columnLayout(DEFAULT_COLUMNS, 703).compact).toBe(true)
    const custom = { ...DEFAULT_COLUMNS, widths: { dependencies: 80, priority: 48 } }
    for (const available of [390, 704, 1120]) {
      const { columns, widths } = columnLayout(custom, available)
      expect(widths[columns.indexOf("dependencies")]).toBe(80)
      expect(widths[columns.indexOf("priority")]).toBe(48)
    }
  })

  it("keeps unavailable fields dormant and restores choices by ID after a rename", () => {
    const id = "field:number:a%25" as const
    const saved = normalizeColumns({ order: [id], visible: [id, "due"], widths: { [id]: 212 } })
    const before = columnLayout(saved, 1200, [{ id, label: "Size" }])
    expect(before.columns).toEqual([id, "due"])
    expect(before.widths).toEqual([212, 76])
    expect(columnLayout(saved, 1200).columns).toEqual(["due"])
    for (const other of ["field:number:b", "field:checkbox:a%25"] as const) {
      const after = columnLayout(saved, 1200, [{ id: other, label: "Size" }])
      expect(after.columns).toEqual(["due"])
      expect(after.order).toContain(other)
    }
    const after = columnLayout(saved, 1200, [{ id, label: "Volume" }])
    expect(after.catalog.get(id)?.label).toBe("Volume")
    expect(after.widths).toEqual(before.widths)
    expect(columnLayout(DEFAULT_COLUMNS, 390, [{ id, label: "Size" }]).columns[0]).toBe("due")
  })

  it("limits manual Task width without losing the wider saved preference", () => {
    const saved = normalizeColumns({ ...DEFAULT_COLUMNS, taskWidth: 620 })
    expect(columnLayout(saved, 320)).toMatchObject({ nameWidth: 216, pinned: true })
    expect(columnLayout(saved, 1440)).toMatchObject({ nameWidth: 620, pinned: true, compact: false })
    expect(normalizeColumns({ taskWidth: -1 }).taskWidth).toBe(140)
    expect(normalizeColumns({ taskWidth: Infinity }).taskWidth).toBeUndefined()
    expect(columnLayout(DEFAULT_COLUMNS, 1440).pinned).toBe(false)
  })

  it("matches layouts after discovery and rechecking a field, while respecting order and widths", () => {
    const settings = normalizeColumns({
      ...DEFAULT_COLUMNS,
      order: [...DEFAULT_COLUMNS.order, "field:number:new"],
      visible: [...DEFAULT_COLUMNS.visible].reverse(),
    })
    expect(matchesLayout(settings, DEFAULT_COLUMNS)).toBe(true)
    expect(matchesLayout({ ...settings, taskWidth: 250 }, DEFAULT_COLUMNS)).toBe(false)
    expect(matchesLayout({ ...settings, widths: { due: 140 } }, DEFAULT_COLUMNS)).toBe(false)
    expect(matchesLayout({ ...settings, order: [...settings.order].reverse() }, DEFAULT_COLUMNS)).toBe(false)
  })

  it("reads legacy preferences and skips broken or duplicate layouts", () => {
    const old = { version: 1, global: { visible: ["type"] }, projects: { a: { visible: [] } } }
    expect(readColumns(JSON.stringify(old)).layouts).toEqual([])
    const layouts = [
      null,
      {},
      { name: "broken" },
      ...["  Mine ", "mine", "compact", "", "a".repeat(61)].map(name => ({
        name,
        settings: { visible: ["type", "bogus"], widths: { type: 0 } },
      })),
    ]
    const store = readColumns(JSON.stringify({ ...old, layouts }))
    expect(store.layouts).toEqual([
      { name: "Mine", settings: { ...DEFAULT_COLUMNS, visible: ["type"], widths: { type: 40 } } },
    ])
    expect(store.projects.a.visible).toEqual([])
    expect(store.global.visible).toEqual(["type"])
  })
  it("recovers malformed storage and unknown versions", () => {
    for (const raw of [null, "broken", "null", '{"version":2}', "[]"])
      expect(readColumns(raw).global).toEqual(DEFAULT_COLUMNS)
  })
  it("sanitizes duplicate and removed fields, and bounds finite widths", () => {
    const settings = normalizeColumns({
      order: ["due", "due", "unknown"],
      visible: ["due", "unknown", "due"],
      widths: { due: 9999, type: -3, branch: "100", tags: NaN },
    })
    expect(settings.order[0]).toBe("due")
    expect(settings.order).toHaveLength(COLUMNS.length)
    expect(settings.visible).toEqual(["due"])
    expect(settings.widths).toEqual({ due: 640, type: 40 })
  })
  it("shares the compact Due-first order with controls and materializes an explicit reorder", () => {
    const compact = columnLayout(DEFAULT_COLUMNS, 390)
    expect(compact.order[0]).toBe("due")
    expect(compact.columns[0]).toBe("due")
    const reordered = { ...DEFAULT_COLUMNS, order: [...compact.order] }
    ;[reordered.order[1], reordered.order[2]] = [reordered.order[2], reordered.order[1]]
    expect(columnLayout(reordered, 390).columns.slice(0, 3)).toEqual(["due", "dependencies", "type"])
    expect(columnLayout(reordered, 1440).columns.slice(0, 3)).toEqual(["due", "dependencies", "type"])
    expect(columnLayout(DEFAULT_COLUMNS, 1440).columns[0]).toBe("type")
  })

  it("allows every optional field to be hidden and isolates project overrides", () => {
    const store = readColumns(
      JSON.stringify({ version: 1, global: DEFAULT_COLUMNS, projects: { garden: { visible: [] } } }),
    )
    expect(store.projects.garden.visible).toEqual([])
    expect(store.global.visible).toEqual(DEFAULT_COLUMNS.visible)
    expect(store.projects.homelab).toBeUndefined()
  })
})
