import {
  COLUMNS,
  DEFAULT_COLUMNS,
  columnLayout,
  matchesLayout,
  normalizeColumns,
  readColumns,
} from "@/lib/data/list-columns"

describe("local List settings", () => {
  it("reserves room for the deepest branch, an in-progress pill and the start of the name", () => {
    expect(columnLayout(DEFAULT_COLUMNS, 955)).toMatchObject({ pinned: true, compact: false, nameWidth: 248 })
    expect(columnLayout(DEFAULT_COLUMNS, 956)).toMatchObject({ pinned: false, compact: false, nameWidth: 248 })
    for (const available of [376, 390, 432, 560, 704, 799, 800, 955, 956, 1120]) {
      const { nameWidth } = columnLayout(DEFAULT_COLUMNS, available)
      expect(nameWidth - 62 - 84 - 8).toBeGreaterThanOrEqual(80)
      expect(available - nameWidth).toBeGreaterThanOrEqual(104)
    }
    const phone = columnLayout(DEFAULT_COLUMNS, 342)
    expect(phone.nameWidth).toBe(214)
    expect(phone.widths[phone.columns.indexOf("priority")]).toBe(84)
  })

  it("caps automatic Task across layouts and leaves manual widths untouched", () => {
    for (const settings of [DEFAULT_COLUMNS, { ...DEFAULT_COLUMNS, visible: ["priority" as const] }]) {
      const layout = columnLayout(settings, 1800)
      expect(layout.nameWidth).toBe(560)
      expect(layout.widths[layout.columns.indexOf("priority")]).toBe(84)
      expect(columnLayout({ ...settings, taskWidth: 800 }, 1800).nameWidth).toBe(800)
      expect(columnLayout({ ...settings, taskWidth: 238 }, 342).nameWidth).toBe(238)
    }
  })

  it("reveals Standard fields one at a time without resizing Task at the pinning threshold", () => {
    let previousCount = 0
    let previousName = 248
    for (let available = 376; available <= 1120; available++) {
      const { nameWidth, widths } = columnLayout(DEFAULT_COLUMNS, available)
      let right = nameWidth
      let count = 0
      for (const width of widths) {
        right += width
        if (right > available) break
        count++
      }
      expect(count - previousCount).toBeGreaterThanOrEqual(0)
      expect(count - previousCount).toBeLessThanOrEqual(1)
      expect(Math.abs(nameWidth - previousName)).toBeLessThanOrEqual(1)
      if (available === 955 || available === 956) expect(count).toBe(8)
      previousCount = count
      previousName = nameWidth
    }
  })

  it("fits a date with a four-digit year even in a narrow layout with fewer fields", () => {
    const dates = ["created", "start", "due", "completed"] as const
    for (const available of [390, 704, 799, 800, 956, 1120]) {
      for (const settings of [DEFAULT_COLUMNS, { ...DEFAULT_COLUMNS, visible: [...dates] }]) {
        const { columns, widths } = columnLayout(settings, available)
        for (const id of dates) expect(widths[columns.indexOf(id)]).toBeGreaterThanOrEqual(88)
      }
    }
  })

  it("keeps explicitly chosen widths across the new thresholds", () => {
    const custom = { ...DEFAULT_COLUMNS, taskWidth: 160, widths: { dependencies: 80, priority: 48, due: 62 } }
    for (const available of [390, 704, 1120]) {
      const { columns, widths, nameWidth } = columnLayout(custom, available)
      expect(nameWidth).toBe(160)
      expect(widths[columns.indexOf("due")]).toBe(62)
      expect(widths[columns.indexOf("dependencies")]).toBe(80)
      expect(widths[columns.indexOf("priority")]).toBe(48)
    }
  })

  it("keeps unavailable fields dormant and restores choices by ID after a rename", () => {
    const id = "field:number:a%25" as const
    const saved = normalizeColumns({ order: [id], visible: [id, "due"], widths: { [id]: 212 } })
    const before = columnLayout(saved, 1200, [{ id, label: "Size" }])
    expect(before.columns).toEqual([id, "due"])
    expect(before.widths).toEqual([212, 88])
    expect(columnLayout(saved, 1200).columns).toEqual(["due"])
    for (const other of ["field:number:b", "field:checkbox:a%25"] as const) {
      const after = columnLayout(saved, 1200, [{ id: other, label: "Size" }])
      expect(after.columns).toEqual(["due"])
      expect(after.order).toContain(other)
    }
    const after = columnLayout(saved, 1200, [{ id, label: "Volume" }])
    expect(after.catalog.get(id)?.label).toBe("Volume")
    expect(after.widths).toEqual(before.widths)
    expect(columnLayout(DEFAULT_COLUMNS, 390, [{ id, label: "Size" }]).columns[0]).toBe("type")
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
  it("keeps the Standard dates in lifecycle order at all widths and honors a custom order", () => {
    const dates = ["created", "start", "due", "completed"]
    const custom = normalizeColumns({ order: ["due", "completed", "created", "start"], visible: dates })
    for (const width of [390, 704, 1440]) {
      const layout = columnLayout(DEFAULT_COLUMNS, width)
      expect(layout.columns.filter(id => dates.includes(id))).toEqual(dates)
      expect(layout.columns).toEqual(layout.order.filter(id => DEFAULT_COLUMNS.visible.includes(id)))
      expect(columnLayout(custom, width).columns).toEqual(["due", "completed", "created", "start"])
    }
  })

  it("upgrades untouched defaults once and preserves hidden discoveries and deliberate choices", () => {
    const visible = ["type", "dependencies", "spent", "due", "created", "start", "completed", "priority"]
    const order = [...visible, ...DEFAULT_COLUMNS.order.slice(8)]
    const old = { visible, order, widths: {} }
    const projects = {
      untouched: { ...old, order: [...order, "field:number:bonus"] },
      resized: { ...old, widths: { due: 108 } },
      pinned: { ...old, taskWidth: 250 },
      hidden: { ...old, visible: visible.slice(1) },
      reordered: { ...old, order: [...order].reverse() },
    }
    const layouts = [{ name: "My dates", settings: projects.reordered }]
    const store = readColumns(JSON.stringify({ version: 1, global: old, projects, layouts }))
    expect(store.global).toEqual(DEFAULT_COLUMNS)
    expect(store.projects).toEqual({
      ...projects,
      untouched: { ...DEFAULT_COLUMNS, order: [...DEFAULT_COLUMNS.order, "field:number:bonus"] },
    })
    expect(store.layouts).toEqual(layouts)
    expect(readColumns(JSON.stringify({ ...store, global: old })).global).toEqual(old)
    const snapshot = { name: "Original", settings: old }
    const saved = readColumns(JSON.stringify({ version: 1, projects: { garden: old }, layouts: [snapshot] }))
    expect(saved.layouts).toEqual([snapshot])
    expect(saved.projects.garden).toEqual(old)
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
