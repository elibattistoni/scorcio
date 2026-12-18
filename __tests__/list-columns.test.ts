import { COLUMNS, DEFAULT_COLUMNS, normalizeColumns, readColumns } from "@/lib/data/list-columns"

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
  it("allows every optional field to be hidden and isolates project overrides", () => {
    const store = readColumns(
      JSON.stringify({ version: 1, global: DEFAULT_COLUMNS, projects: { garden: { visible: [] } } }),
    )
    expect(store.projects.garden.visible).toEqual([])
    expect(store.global.visible).toEqual(DEFAULT_COLUMNS.visible)
    expect(store.projects.homelab).toBeUndefined()
  })
})
