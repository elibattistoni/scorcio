import { COLUMNS, DEFAULT_COLUMNS, columnLayout, normalizeColumns, readColumns } from "@/lib/data/list-columns"

describe("local List settings", () => {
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
