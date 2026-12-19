import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { Dashboard } from "@/components/dashboard/Dashboard"
import { Modal } from "@/components/dashboard/Modal"
import { DependencyBadge } from "@/components/dashboard/TaskBits"
import { ProjectPage } from "@/components/dashboard/ProjectViews"
import { ProjectGraphView } from "@/components/dashboard/ProjectGraph"
import { AppShell } from "@/components/dashboard/Shell"
import { previousEntryIsSamePage } from "@/components/dashboard/TaskLink"
import { ENTRY_TABS_KEY } from "@/lib/tab-history"
import { TaskList } from "@/components/dashboard/TaskList"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { DocWindow } from "@/components/dashboard/DocWindow"
import { DataProvider } from "@/components/dashboard/DataProvider"
import { ViewOptionsProvider } from "@/components/dashboard/ViewOptions"
import { SourceProvider } from "@/components/sources/SourceContext"
import { addDays } from "@/lib/data/tasks"
import { currentDay } from "@/lib/data/today"
import { formatDay } from "@/lib/data/format"
import { createDemoSource } from "@/lib/data/demo-source"
import { DataSourceError, type DataSource } from "@/lib/data/source"
import type { BodyBlock } from "@/lib/data/types"
import { PageBody } from "@/components/dashboard/PageBody"
import { fixedSource, navigation, renderWithData } from "@/test/render-with-data"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

// jsdom has no matchMedia (the theme toggle in the sidebar reads it).
beforeAll(() => {
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })
})

beforeEach(() => {
  navigation.reset()
  localStorage.clear()
})

/** Fakes the browser's Navigation API: the tab's history entries, the last one current. */
/** History entries on these pages, all in one app tab (lib/tab-history.ts keeps that by entry key). */
function stubHistory(...urls: string[]) {
  stubTabHistory(...urls.map(url => [url, "tab"] as [string, string]))
}

/** History entries on these pages, each in the app tab given (undefined: not known). */
function stubTabHistory(...pages: [url: string, tab: string | undefined][]) {
  const entries = pages.map(([url], index) => ({
    url: new URL(url, "http://127.0.0.1:4310").href,
    index,
    key: `k${index}`,
  }))
  const owners = Object.fromEntries(pages.flatMap(([, tab], i) => (tab ? [[`k${i}`, tab]] : [])))
  sessionStorage.setItem(ENTRY_TABS_KEY, JSON.stringify(owners))
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: { currentEntry: entries.at(-1), entries: () => entries },
  })
}
afterEach(() => {
  delete (window as { navigation?: unknown }).navigation
  sessionStorage.clear()
})

describe("TaskList", () => {
  it("saves a named snapshot, switches, reopens and manages it without changing other projects", async () => {
    const button = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
    const choose = (value: string) => fireEvent.change(screen.getByLabelText("List layout"), { target: { value } })
    const nameLayout = (value: string) => fireEvent.change(screen.getByLabelText("Layout name"), { target: { value } })
    const open = async (id: string) => {
      const view = renderWithData(<TaskList projectId={id} />)
      await screen.findByTestId("list-header")
      button("Columns")
      return view
    }
    const garden = await open("garden")
    const field = () => screen.getByRole("separator", { name: "Resize Work area" })
    expect(screen.getByLabelText("Work area")).not.toBeChecked()
    fireEvent.click(screen.getByLabelText("Work area"))
    expect(screen.getAllByText("Greenhouse").length).toBeGreaterThan(0)
    button("Close columns")
    button("Move Work area")
    button("Move Type")
    const task = () => screen.getByRole("separator", { name: "Resize Task" })
    fireEvent.keyDown(task(), { key: "ArrowLeft" })
    const savedWidth = task().getAttribute("aria-valuenow")
    const resizedFieldWidth = String(Number(field().getAttribute("aria-valuenow")) + 16)
    fireEvent.keyDown(field(), { key: "ArrowRight" })
    button("Columns")
    button("Save current layout")
    nameLayout("compact")
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    nameLayout("Field  day")
    button("Save")
    choose("Compact")
    button("Apply")
    expect(screen.getByLabelText("Work area")).not.toBeChecked()
    garden.unmount()
    const other = await open("homelab")
    expect(screen.getByLabelText("Type")).toBeChecked()
    choose("Field  day")
    button("Apply")
    expect(field()).toHaveAttribute("aria-valuenow", resizedFieldWidth)
    expect(task().getAttribute("aria-valuenow")).toBe(savedWidth)
    expect(
      within(screen.getByTestId("list-header")).getAllByRole("button", { name: /^Move / })[0],
    ).toHaveAccessibleName("Move Work area")
    button("Rename")
    nameLayout("Studio")
    button("Save")
    other.unmount()
    const reopened = await open("homelab")
    expect(field()).toHaveAttribute("aria-valuenow", resizedFieldWidth)
    choose("Studio")
    button("Remove")
    button("Confirm removal")
    expect(screen.queryByRole("option", { name: "Studio" })).toBeNull()
    expect(field()).toHaveAttribute("aria-valuenow", resizedFieldWidth)
    button(/^Follow the default/)
    expect(screen.getByLabelText("Work area")).not.toBeChecked()
    reopened.unmount()
    await open("garden")
    expect(screen.getByLabelText("Type")).not.toBeChecked()
    expect(screen.getByLabelText("Due")).toBeChecked()
  }, 15000)

  it("keeps session preferences and the failure notice across remounts and unrelated storage events", async () => {
    const write = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota", "QuotaExceededError")
    })
    const first = renderWithData(<TaskList projectId="garden" />)
    await screen.findByTestId("list-header")
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Tags" }))
    first.unmount()
    renderWithData(<TaskList projectId="garden" />)
    await screen.findByTestId("list-header")
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    expect(screen.getByText(/browser storage is unavailable/)).toBeInTheDocument()
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "theme", storageArea: localStorage })))
    act(() =>
      window.dispatchEvent(
        new StorageEvent("storage", { key: "scorcio:list-columns:v1", storageArea: sessionStorage }),
      ),
    )
    expect(screen.getByRole("checkbox", { name: "Tags" })).toBeChecked()
    expect(screen.getByText(/browser storage is unavailable/)).toBeInTheDocument()
    write.mockRestore()
    // A successful retry with identical settings must clear the shared failure notice too.
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Due" }), { key: "Home" })
    expect(screen.queryByText(/browser storage is unavailable/)).not.toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Tags" })).toBeChecked()
  })

  it("keeps the chooser in the header and moves visible fields with the keyboard or two taps", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const header = within(await screen.findByTestId("list-header"))
    const trigger = screen.getByRole("button", { name: "Columns" })
    expect(trigger.querySelector("svg")).toBeInTheDocument()
    expect(screen.getByRole("group", { name: "Task search, filters and sorting" })).not.toContainElement(trigger)
    fireEvent.focus(trigger)
    expect(screen.getByRole("tooltip")).toHaveTextContent("Columns")
    fireEvent.keyDown(trigger, { key: "Escape" })
    expect(screen.queryByRole("tooltip")).toBeNull()
    fireEvent.click(trigger)
    const panel = within(screen.getByRole("region", { name: "List columns" }))
    expect(panel.queryByRole("button", { name: /earlier|later/i })).toBeNull()
    expect(panel.getByRole("button", { name: "Reset to Standard" })).toBeDisabled()
    fireEvent.keyDown(trigger, { key: "Escape" })
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole("tooltip")).toBeNull()
    fireEvent.mouseEnter(trigger)
    expect(screen.getByRole("tooltip")).toHaveTextContent("Columns")
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("tooltip")).toBeNull()
    const type = header.getByRole("button", { name: "Move Type" })
    fireEvent.keyDown(type, { key: "ArrowRight", altKey: true })
    const first = () => header.getAllByRole("button", { name: /^Move / })[0]
    expect(first()).toHaveAccessibleName("Move Dependencies")
    fireEvent.click(type)
    fireEvent.keyDown(type, { key: "Escape" })
    expect(type).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(type)
    fireEvent.click(first())
    expect(first()).toBe(type)
  })

  it("moves by pointer without native drag, ignores the following click and cancels with Escape", async () => {
    const previous = window.PointerEvent
    const capture = HTMLElement.prototype.setPointerCapture
    const hit = document.elementFromPoint
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent })
    HTMLElement.prototype.setPointerCapture = jest.fn()
    try {
      renderWithData(<TaskList projectId="garden" />)
      const header = within(await screen.findByTestId("list-header"))
      const type = header.getByRole("button", { name: "Move Type" })
      const dependencies = header.getByRole("button", { name: "Move Dependencies" })
      const first = () => header.getAllByRole("button", { name: /^Move / })[0]
      expect(type.draggable).toBe(false)
      expect(header.queryByRole("button", { name: /Scroll list/ })).toBeNull()
      document.elementFromPoint = () => dependencies
      for (const cancel of [true, false]) {
        fireEvent.pointerDown(type, { button: 0, clientX: 20 })
        fireEvent.pointerMove(type, { clientX: 80 })
        expect(dependencies.parentElement).toHaveAttribute("data-destination")
        if (cancel) fireEvent.keyDown(type, { key: "Escape" })
        fireEvent.pointerUp(type, { clientX: 80 })
        fireEvent.click(type, { detail: 1 })
        expect(first()).toBe(cancel ? type : dependencies)
        expect(type).toHaveAttribute("aria-pressed", "false")
        expect(dependencies.parentElement).not.toHaveAttribute("data-destination")
      }
    } finally {
      Object.defineProperty(window, "PointerEvent", { configurable: true, value: previous })
      HTMLElement.prototype.setPointerCapture = capture
      document.elementFromPoint = hit
    }
  })

  it("identifies the active layout, resets this project only and explains local storage", async () => {
    const view = renderWithData(<TaskList projectId="garden" />)
    await screen.findByTestId("list-header")
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
    click("Columns")
    const picker = screen.getByLabelText("List layout")
    expect(picker).toHaveValue("Standard")
    expect(screen.getByText(/copies you can use across projects in this browser/)).toBeVisible()
    fireEvent.click(screen.getByLabelText("Branch"))
    expect(picker).toHaveDisplayValue("Custom")
    click(/^Set as default/)
    fireEvent.change(picker, { target: { value: "Compact" } })
    expect(screen.getByText(/Current layout/)).toHaveTextContent("Custom")
    click("Apply")
    expect(picker).toHaveValue("Compact")
    click("Reset to Standard")
    expect(
      Array.from(screen.getByTestId("list-header").querySelectorAll("[data-column]"), el =>
        el.getAttribute("data-column"),
      ),
    ).toEqual(["type", "dependencies", "spent", "created", "start", "due", "completed", "priority"])
    expect(picker).toHaveValue("Standard")
    expect(screen.getByLabelText("Branch")).not.toBeChecked()
    expect(screen.getByLabelText("Type")).toBeChecked()
    view.unmount()
    renderWithData(<TaskList projectId="homelab" />)
    await screen.findByTestId("list-header")
    click("Columns")
    expect(screen.getByLabelText("Branch")).toBeChecked()
  })

  it("saves Task width globally and restores automatic sizing independently per project", async () => {
    const first = renderWithData(<TaskList projectId="garden" />)
    const divider = () => screen.getByRole("separator", { name: "Resize Task" })
    await screen.findByTestId("list-header")
    const auto = Number(divider().getAttribute("aria-valuenow"))
    fireEvent.keyDown(divider(), { key: "ArrowLeft" })
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    fireEvent.click(screen.getByRole("button", { name: /^Set as default/ }))
    first.unmount()
    const other = renderWithData(<TaskList projectId="homelab" />)
    await screen.findByTestId("list-header")
    expect(divider()).toHaveAttribute("aria-valuenow", String(auto - 16))
    fireEvent.doubleClick(divider())
    expect(divider()).toHaveAttribute("aria-valuenow", String(auto))
    other.unmount()
    renderWithData(<TaskList projectId="garden" />)
    await screen.findByTestId("list-header")
    expect(divider()).toHaveAttribute("aria-valuenow", String(auto - 16))
    fireEvent.keyDown(divider(), { key: "Home" })
    expect(divider()).toHaveAttribute("aria-valuenow", String(auto))
  })

  it("previews a pointer drag, saves once on completion and rolls back cancellation", async () => {
    const previousPointerEvent = window.PointerEvent
    const previousCapture = HTMLElement.prototype.setPointerCapture
    Object.defineProperty(window, "PointerEvent", { configurable: true, value: MouseEvent })
    HTMLElement.prototype.setPointerCapture = jest.fn()
    try {
      renderWithData(<TaskList projectId="garden" />)
      await screen.findByTestId("list-header")
      const separator = screen.getByRole("separator", { name: "Resize Due" })
      const table = separator.closest("[data-compact]") as HTMLElement
      const task = screen.getByRole("separator", { name: "Resize Task" })
      const auto = table.style.getPropertyValue("--name-width")
      const writes = jest.spyOn(Storage.prototype, "setItem")
      fireEvent.pointerDown(task, { button: 0, clientX: 200 })
      fireEvent.pointerMove(task, { clientX: 160 })
      expect(table.style.getPropertyValue("--name-width")).not.toBe(auto)
      fireEvent.pointerCancel(task)
      expect(table.style.getPropertyValue("--name-width")).toBe(auto)
      expect(table.dataset.pinned).toBe("false")
      for (const handle of [task, separator]) {
        const original = table.style.cssText
        fireEvent.pointerDown(handle, { button: 0, clientX: 200 })
        fireEvent.pointerMove(handle, { clientX: 160 })
        expect(table.style.cssText).not.toBe(original)
        fireEvent.keyDown(window, { key: "Escape" })
        fireEvent.lostPointerCapture(handle)
        fireEvent.pointerUp(handle)
        expect(table.style.cssText).toBe(original)
        expect(writes).not.toHaveBeenCalled()
      }
      fireEvent.pointerDown(separator, { button: 0, clientX: 100 })
      fireEvent.pointerMove(separator, { clientX: 120 })
      fireEvent.pointerMove(separator, { clientX: 140 })
      expect(table.style.getPropertyValue("--columns")).toContain("128px")
      expect(writes).not.toHaveBeenCalled()
      fireEvent.pointerUp(separator)
      fireEvent.lostPointerCapture(separator)
      expect(writes).toHaveBeenCalledTimes(1)
      expect(separator).toHaveAttribute("aria-valuenow", "128")
      fireEvent.pointerDown(separator, { button: 0, clientX: 100 })
      fireEvent.pointerMove(separator, { clientX: 180 })
      fireEvent.pointerCancel(separator)
      fireEvent.lostPointerCapture(separator)
      expect(writes).toHaveBeenCalledTimes(1)
      expect(table.style.getPropertyValue("--columns")).toContain("128px")
      expect(table.style.getPropertyValue("--columns")).not.toContain("208px")
      writes.mockRestore()
    } finally {
      Object.defineProperty(window, "PointerEvent", { configurable: true, value: previousPointerEvent })
      HTMLElement.prototype.setPointerCapture = previousCapture
    }
  })

  it("persists column visibility, order and keyboard widths across project switches and resets", async () => {
    const view = renderWithData(<TaskList projectId="garden" />)
    await screen.findByTestId("list-header")
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Branch" }))
    const defaultDue = Number(screen.getByRole("separator", { name: "Resize Due" }).getAttribute("aria-valuenow"))
    fireEvent.keyDown(screen.getByRole("button", { name: "Move Branch" }), { key: "ArrowLeft", altKey: true })
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Due" }), { key: "ArrowRight" })
    expect(screen.getByRole("separator", { name: "Resize Due" })).toHaveAttribute(
      "aria-valuenow",
      String(defaultDue + 16),
    )
    fireEvent.click(screen.getByRole("button", { name: /^Set as default/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Branch" }))
    view.unmount()
    const other = renderWithData(<TaskList projectId="homelab" />)
    expect(within(await screen.findByTestId("list-header")).getByText("Branch")).toBeInTheDocument()
    other.unmount()
    renderWithData(<TaskList projectId="garden" />)
    expect(within(await screen.findByTestId("list-header")).queryByText("Branch")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    fireEvent.click(screen.getByRole("button", { name: /^Follow the default/ }))
    expect(within(screen.getByTestId("list-header")).getByText("Branch")).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Due" }), { key: "Home" })
    expect(screen.getByRole("separator", { name: "Resize Due" })).toHaveAttribute("aria-valuenow", String(defaultDue))
    fireEvent.change(screen.getByLabelText("List layout"), { target: { value: "Standard" } })
    fireEvent.click(screen.getByRole("button", { name: "Apply" }))
    expect(within(screen.getByTestId("list-header")).queryByText("Branch")).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("region", { name: "List columns" }), { key: "Escape" })
    expect(screen.getByRole("button", { name: "Columns" })).toHaveFocus()
  })

  it("groups by status and nests collapsible subtasks under their parent", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const inProgress = await screen.findByRole("region", { name: /in progress/ })
    expect(within(inProgress).getByText("Planting calendar view")).toBeInTheDocument()
    expect(within(inProgress).getByRole("heading").firstElementChild).toHaveClass("rounded")
    const subtasks = screen.getByRole("list", { name: "Subtasks of Planting calendar view" })
    expect(within(subtasks).getAllByRole("listitem")).toHaveLength(3)
    for (const [id, status] of [
      ["g1", "in progress"],
      ["g1a", "done"],
      ["g1b", "in progress"],
      ["g1c", "todo"],
    ]) {
      const pill = within(screen.getByTestId("row-" + id)).getByText(status)
      expect(pill.parentElement).toHaveClass("rounded")
      expect(pill.closest("a")).toHaveAccessibleName(expect.stringContaining(status))
    }

    fireEvent.click(screen.getByRole("button", { name: "Collapse 3 subtasks of Planting calendar view" }))
    expect(screen.queryByRole("list", { name: "Subtasks of Planting calendar view" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Expand 3 subtasks of Planting calendar view" })).toHaveAttribute(
      "aria-expanded",
      "false",
    )
  })

  it("shows the row details: blocked, blocking and priority, without the checklist, release and tags", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const calendar = await screen.findByTestId("row-g1")
    expect(within(calendar).getByTitle("Priority: high")).toHaveTextContent("Priority: high")
    expect(within(calendar).getByText("high")).toBeInTheDocument()
    expect(within(calendar).getByRole("img", { name: "Blocking 1 task" })).toBeInTheDocument()
    expect(
      within(screen.getByTestId("row-g4")).getByRole("img", { name: "Blocked by 3 open tasks" }),
    ).toBeInTheDocument()
    expect(within(calendar).queryByText("3/5")).not.toBeInTheDocument()
    expect(within(calendar).queryByTitle(/^Release/)).not.toBeInTheDocument()
    expect(screen.getByText(/^Store the API key/)).toBeInTheDocument()
    expect(screen.queryByText("#security")).not.toBeInTheDocument()
  })

  it("counts only open prerequisites, all outgoing links and flags incomplete counts independently", async () => {
    const data = await createDemoSource().loadWorkspace()
    const task = (id: string) => data.tasks.find(t => t.id === id)!
    task("g11").blockedBy.push("g1a") // done
    task("g11").blockedByTruncated = true
    task("g11").blockingTruncated = true
    task("g1c").blockedByTruncated = true // only known blocker is done
    task("g1c").blockingTruncated = true
    renderWithData(<TaskList projectId="garden" />, fixedSource(data))
    const row = within(await screen.findByTestId("row-g11"))
    for (const [name, count] of [
      ["Blocked by at least 1 open task", "1+"],
      ["Blocking at least 2 tasks", "2+"],
    ]) {
      const icon = row.getByRole("img", { name })
      expect(icon).toHaveAttribute("title", name)
      expect(icon).toHaveTextContent(count)
      expect(icon.querySelector("circle")).toBeTruthy()
    }
    const unknown = within(screen.getByTestId("row-g1c"))
    expect(unknown.getAllByRole("img", { name: /unknown number/ }).map(el => el.textContent)).toEqual(["?", "?"])
    expect(screen.getByTestId("row-g2").querySelector('[data-column="dependencies"]')).toHaveTextContent(/^$/)
  })

  it("shows calendar days for adjacent dates and includes a different year", async () => {
    const data = await createDemoSource().loadWorkspace()
    const year = Number(currentDay().slice(0, 4))
    const prior = `${year - 1}-12-19`
    Object.assign(
      data.tasks.find(t => t.id === "g1")!,
      {
        created: prior + "T09:30:00",
        start: currentDay() + "T08:00:00",
        due: currentDay(),
        completed: addDays(currentDay(), -1),
      },
    )
    renderWithData(<TaskList projectId="garden" />, fixedSource(data))
    const row = await screen.findByTestId("row-g1")
    const dates = Array.from(row.querySelectorAll("time"))
    expect(dates).toHaveLength(4)
    expect(dates[0]).toHaveTextContent(`19 Dec ${year - 1}`)
    for (const date of dates) expect(date.textContent).toBe(formatDay(date.dateTime, year))
  })

  it("shows compact PR and related task links, duration estimates and missing relation markers", async () => {
    const data = await createDemoSource().loadWorkspace()
    const task = (id: string) => data.tasks.find(t => t.id === id)!
    task("g1").name = "GP-52 · Prototype"
    task("g1").estimateHours = 1.75
    task("g4").name = "T92 — Review"
    task("g4").blockedBy.push("missing")
    task("g4").blockedByTruncated = true
    task("g4").prLink = "javascript:alert(1)"
    task("g4").estimateHours = 0
    renderWithData(<TaskList projectId="garden" />, fixedSource(data))
    await screen.findByTestId("list-header")
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    for (const name of ["PR link", "Estimate", "Blocked by", "Blocking"]) {
      fireEvent.click(screen.getByRole("checkbox", { name }))
    }
    const first = within(screen.getByTestId("row-g1"))
    const last = within(screen.getByTestId("row-g4"))
    expect(first.getByRole("link", { name: "PR #14" })).toHaveAttribute("href", task("g1").prLink)
    expect(first.getByRole("link", { name: /^T92/ })).toHaveAttribute("href", "/?task=g4")
    expect(last.getByRole("link", { name: /^GP-52/ })).toHaveAttribute("href", "/?task=g1")
    expect(last.getByText(/Unavailable task/)).toHaveTextContent("(incomplete)")
    expect(last.queryByText(/javascript/)).toBeNull()
    expect(first.getByText("1 h 45 min")).toBeInTheDocument()
    expect(last.getByText("0 min")).toBeInTheDocument()
  })

  it("uses unnumbered titles for related links and exposes clipped text on hover", async () => {
    const data = await createDemoSource().loadWorkspace()
    const task = data.tasks.find(t => t.id === "g1")!
    task.branch = "feature/seedling-calendar"
    task.tags = ["learning", "security"]
    renderWithData(<TaskList projectId="garden" />, fixedSource(data))
    const row = within(await screen.findByTestId("row-g1"))
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    for (const name of ["Branch", "Tags", "Blocking", "Work area"]) {
      fireEvent.click(screen.getByRole("checkbox", { name }))
    }
    const related = row.getByRole("link", { name: "Rain forecast on the dashboard" })
    expect(related).toHaveAttribute("href", "/?task=g4")
    expect(related).not.toHaveTextContent("Task 1")
    expect(row.getByTitle(task.name)).toHaveTextContent(task.name)
    expect(row.getByTitle(task.branch)).toHaveTextContent(task.branch)
    expect(row.getByTitle("learning, security")).toHaveTextContent("learning, security")
    expect(screen.getAllByTitle("Greenhouse").length).toBeGreaterThan(0)
  })

  it("reveals the focused related task in a narrow cell and keeps the offset on blur", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const row = await screen.findByTestId("row-g4")
    fireEvent.click(screen.getByRole("button", { name: "Columns" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Blocked by" }))
    fireEvent.click(screen.getByRole("button", { name: "Close columns" }))
    const cell = row.querySelector<HTMLElement>('[data-column="blockedBy"]')!
    const [first, second] = within(cell).getAllByRole("link")
    Object.defineProperties(cell, { clientWidth: { value: 60 }, scrollWidth: { value: 300 } })
    cell.getBoundingClientRect = () => new DOMRect(200, 0, 60, 40)
    first.getBoundingClientRect = () => new DOMRect(200 - cell.scrollLeft, 0, 40, 40)
    second.getBoundingClientRect = () => new DOMRect(310 - cell.scrollLeft, 0, 80, 40)
    cell.scrollIntoView = jest.fn()
    second.focus()
    await waitFor(() => expect(cell.scrollLeft).toBe(110))
    expect(cell.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" })
    second.blur()
    expect(cell.scrollLeft).toBe(110)
    first.focus()
    await waitFor(() => expect(cell.scrollLeft).toBe(0))
  })

  it("uses a calendar date for a due date two days ago", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const row = within(await screen.findByTestId("row-g2"))
    expect(row.getByRole("button", { name: /^Overdue / })).toHaveTextContent(/^Overdue \d{1,2} [A-Z][a-z]{2}/)
  })

  it("announces a missing priority without repeating the default task type", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const milestone = within(await screen.findByTestId("row-g10"))
    expect(milestone.getByText("No priority")).toHaveClass("sr-only")
    expect(milestone.getByText("Type: milestone")).toHaveClass("sr-only")
    expect(screen.queryByText("Type: task")).not.toBeInTheDocument()
  })

  it("names the columns above the list", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const header = await screen.findByTestId("list-header")
    for (const name of [
      "Task",
      "Type",
      "Dependencies",
      "Time spent",
      "Created",
      "Started",
      "Due",
      "Done",
      "Priority",
    ]) {
      expect(within(header).getByText(name)).toBeInTheDocument()
    }
  })

  it("scrolls all groups together and keeps their headings aligned", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const viewport = await screen.findByRole("region", { name: "Project tasks" })
    expect(viewport).toHaveAttribute("tabindex", "0")
    expect(within(viewport).getByTestId("row-g1a")).toBeInTheDocument()
    expect(within(viewport).getByTestId("row-g4")).toBeInTheDocument()
    fireEvent.scroll(viewport, { target: { scrollLeft: 123 } })
    expect(screen.getByTestId("list-header").scrollLeft).toBe(123)
  })

  it("pans the focused List with arrows and leaves browser shortcuts alone", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const viewport = await screen.findByRole("region", { name: "Project tasks" })
    const taskColumn = screen.getByTestId("list-header").firstElementChild!
    Object.defineProperty(taskColumn, "clientWidth", { value: 300 })
    viewport.focus()
    fireEvent.keyDown(viewport, { key: "ArrowRight" })
    expect(viewport.scrollLeft).toBeGreaterThan(0)
    expect(fireEvent.keyDown(viewport, { key: "ArrowLeft", metaKey: true })).toBe(true)
    expect(viewport.scrollLeft).toBeGreaterThan(0)
    fireEvent.keyDown(viewport, { key: "ArrowLeft" })
    expect(viewport.scrollLeft).toBe(0)
  })

  it("reveals dates on tap outside the task link and never adds a time to a date-only value", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const row = within(await screen.findByTestId("row-g1b"))
    const due = row.getByRole("button", { name: /^Due / })
    const date = due.querySelector("time")!
    const label = formatDay(date.dateTime, Number(currentDay().slice(0, 4)))
    expect(date.textContent).toBe(label)
    expect(due.closest("a")).toBeNull()
    fireEvent.click(due)
    expect(due).toHaveTextContent(/^Due \d{1,2} \w{3} \d{4}$/)
    fireEvent.click(due)
    expect(date.textContent).toBe(label)
    const created = row.getByRole("button", { name: /^Created at / })
    fireEvent.click(created)
    expect(created).toHaveTextContent(/09:30$/)
  })

  it("marks bugs and milestones in the Type column and filters by type", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const bug = (await screen.findByText("Fix watering reminders sent twice")).closest<HTMLElement>("[data-testid]")!
    expect(within(bug).getByTitle("Type: bug")).toHaveTextContent("Type: bug")
    expect(within(screen.getByTestId("row-g1")).queryByTitle(/^Type/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    fireEvent.click(screen.getByText("Type", { selector: "summary" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "bug" }))
    expect(screen.getByText("Fix watering reminders sent twice")).toBeInTheDocument()
    expect(screen.queryByText("Rain forecast on the dashboard")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))
    expect(screen.getByText("Rain forecast on the dashboard")).toBeInTheDocument()
  })

  it("links each row to the task modal on the current page", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden"
    renderWithData(<TaskList projectId="garden" />)
    const row = await screen.findByTestId("row-g1")
    expect(within(row).getByRole("link")).toHaveAttribute("href", "/project?id=garden&task=g1")
  })

  it("combines multi-select filters with search and resets them together", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const search = await screen.findByRole("searchbox")
    fireEvent.change(search, { target: { value: "weather" } })
    const trigger = screen.getByRole("button", { name: "Filters" })
    fireEvent.click(trigger)
    const filters = within(screen.getByRole("region", { name: "Filters" }))
    for (const [label, ...values] of [
      ["Status", "todo", "in progress"],
      ["Release", "R0.1"],
      ["Priority", "urgent", "high"],
      ["Type", "task"],
      ["Tags", "security"],
    ]) {
      fireEvent.click(filters.getByText(label, { selector: "summary" }))
      for (const name of values) fireEvent.click(filters.getByRole("checkbox", { name }))
    }
    fireEvent.click(filters.getByRole("checkbox", { name: "Hide done" }))
    expect(trigger).toHaveAccessibleDescription("Filters active")
    expect(screen.getByTestId("row-g3")).toBeInTheDocument()
    fireEvent.click(filters.getByRole("checkbox", { name: "high" }))
    expect(screen.getByRole("status")).toHaveTextContent("No tasks match")
    fireEvent.click(filters.getByRole("button", { name: "Clear filters" }))
    expect(search).toHaveValue("")
    expect(trigger).not.toHaveAccessibleDescription()
    expect(filters.queryAllByRole("checkbox", { checked: true })).toHaveLength(0)
    expect(screen.getByTestId("row-g2")).toBeInTheDocument()
  })

  it("dismisses panels on Escape, outside press or search focus, including Ctrl+F with Caps Lock", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const search = await screen.findByRole("searchbox")
    fireEvent.change(search, { target: { value: "frost" } })
    const filters = screen.getByRole("button", { name: "Filters" })
    const sort = screen.getByRole("button", { name: "Sort" })
    fireEvent.mouseEnter(filters)
    expect(screen.getByRole("tooltip")).toHaveTextContent("Filters")
    expect(fireEvent.keyDown(document, { key: "Escape" })).toBe(true)
    expect(screen.queryByRole("tooltip")).toBeNull()
    fireEvent.click(filters)
    const panel = screen.getByRole("region", { name: "Filters" })
    expect(panel).toHaveFocus()
    expect(fireEvent.keyDown(panel, { key: "Escape" })).toBe(false)
    expect(filters).toHaveFocus()
    expect(search).toHaveValue("frost")
    fireEvent.click(sort)
    fireEvent.pointerDown(document.body)
    expect(sort).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(filters)
    fireEvent.click(sort)
    expect(filters).toHaveAttribute("aria-expanded", "false")
    fireEvent.keyDown(window, { key: "F", code: "KeyF", ctrlKey: true })
    expect(search).toHaveFocus()
    expect(sort).toHaveAttribute("aria-expanded", "false")
    fireEvent.keyDown(search, { key: "Escape" })
    expect(search).toHaveValue("")
  })

  it("hide done removes the done groups and done subtasks", async () => {
    renderWithData(<TaskList projectId="garden" />)
    expect(await screen.findByRole("region", { name: /^done/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide done" }))
    expect(screen.queryByRole("region", { name: /^done/ })).not.toBeInTheDocument()
    expect(screen.queryByText("Month grid component")).not.toBeInTheDocument()
    expect(screen.getByText("Frost date markers")).toBeInTheDocument()
  })

  it("puts the cursor in the search box on Ctrl+F (⌘F on a Mac), with its text selected", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const search = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search tasks by name" })
    expect(search).toHaveAttribute("aria-keyshortcuts", "Control+f")
    expect(screen.getByText("Ctrl+F")).toBeInTheDocument()
    fireEvent.change(search, { target: { value: "frost" } })
    expect(screen.queryByText("Ctrl+F")).not.toBeInTheDocument()
    search.blur()

    const press = () => fireEvent.keyDown(window, { key: "f", code: "KeyF", ctrlKey: true })
    expect(press()).toBe(false) // handled: the browser's find doesn't open
    expect(search).toHaveFocus()
    expect([search.selectionStart, search.selectionEnd]).toEqual([0, 5])

    // While a task window makes the list inert, the key is left to the browser.
    search.blur()
    search.closest("div")!.setAttribute("inert", "")
    expect(press()).toBe(true)
    expect(search).not.toHaveFocus()
  })

  it("searches task names from the box above the list, keeping a matching subtask's parent", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const search = await screen.findByRole("searchbox", { name: "Search tasks by name" })
    fireEvent.change(search, { target: { value: "frost" } })
    expect(screen.getByText("Frost date markers")).toBeInTheDocument()
    expect(screen.getByText("Frost alerts on the phone")).toBeInTheDocument()
    // The parent of a matching subtask stays, for context.
    expect(screen.getByText("Planting calendar view")).toBeInTheDocument()
    expect(screen.queryByText("Rain forecast on the dashboard")).not.toBeInTheDocument()

    // No collapse button while the search keeps the parents open.
    expect(screen.queryByRole("button", { name: /Collapse .* of Planting calendar view/ })).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: "nothing like this" } })
    expect(screen.getByText("No tasks match “nothing like this”")).toBeInTheDocument()
    // Heard while typing in the box.
    expect(screen.getByRole("status")).toHaveTextContent("No tasks match")
    // The empty state's own Clear filters (the toolbar has one too) empties the box.
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" }).at(-1)!)
    expect(search).toHaveValue("")
    expect(screen.getByText("Rain forecast on the dashboard")).toBeInTheDocument()
  })

  it("keeps a collapsed parent collapsed after a search", async () => {
    renderWithData(<TaskList projectId="garden" />)
    fireEvent.click(await screen.findByRole("button", { name: /Collapse .* of Planting calendar view/ }))
    expect(screen.queryByText("Frost date markers")).not.toBeInTheDocument()
    const search = screen.getByRole("searchbox", { name: "Search tasks by name" })
    fireEvent.change(search, { target: { value: "frost" } })
    expect(screen.getByText("Frost date markers")).toBeInTheDocument()
    fireEvent.change(search, { target: { value: "" } })
    expect(screen.queryByText("Frost date markers")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Expand .* of Planting calendar view/ })).toBeInTheDocument()
  })

  it("shows an empty state with a way out when no task matches the filters", async () => {
    renderWithData(<TaskList projectId="homelab" />)
    await screen.findByText("Back up the NAS to an external disk")
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    fireEvent.click(screen.getByText("Release", { selector: "summary" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "R1.0" }))
    expect(screen.getByText("No tasks match these filters")).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0])
    expect(screen.getByText("Back up the NAS to an external disk")).toBeInTheDocument()
  })

  it("shows when each task was created, in the list only", async () => {
    const { unmount } = renderWithData(<TaskList projectId="garden" />)
    const row = await screen.findByTestId("row-g1")
    expect(within(row).getByTitle(/^Created at \d{1,2} \w{3} \d{4}, 09:30$/)).toHaveTextContent(/^Created at \d/)
    unmount()
    renderWithData(<Dashboard />)
    await screen.findAllByTestId("row-g1")
    expect(screen.queryByTitle(/^Created at/)).not.toBeInTheDocument()
  })

  it("shows when each task started and was done, in the list only, and nothing before that", async () => {
    const { unmount } = renderWithData(<TaskList projectId="garden" />)
    const started = await screen.findByTestId("row-g1")
    expect(within(started).getByTitle(/^Started \d{1,2} \w{3} \d{4}, 09:10$/)).toHaveTextContent(
      /^Started \d{1,2} [A-Z][a-z]{2}( \d{4})?$/,
    )
    expect(within(started).queryByTitle(/^Done/)).not.toBeInTheDocument()
    const done = screen.getByTestId("row-g1a")
    expect(within(done).getByTitle(/^Done \d{1,2} \w{3} \d{4}, 16:30$/)).toHaveTextContent(
      /^Done \d{1,2} [A-Z][a-z]{2}( \d{4})?$/,
    )
    unmount()
    renderWithData(<Dashboard />)
    await screen.findAllByTestId("row-g1")
    expect(screen.queryByTitle(/^(Started|Done) /)).not.toBeInTheDocument()
  })

  it("sorts by priority and creation date in both directions", async () => {
    renderWithData(<TaskList projectId="garden" />)
    const todo = await screen.findByRole("region", { name: /todo/ })
    const order = () =>
      within(todo)
        .getAllByTestId(/^row-/)
        .map(r => r.dataset.testid)
        .filter(id => ["row-g2", "row-g4", "row-g7"].includes(id!))
    fireEvent.click(screen.getByRole("button", { name: "Sort" }))
    expect(screen.getByRole("radio", { name: /Urgent first/ })).toBeChecked()
    expect(order()).toEqual(["row-g2", "row-g4", "row-g7"]) // urgent, normal, low

    fireEvent.click(screen.getByRole("radio", { name: /Low priority first/ }))
    expect(order()).toEqual(["row-g7", "row-g4", "row-g2"])

    // Another sort starts in its own direction: newest first.
    fireEvent.click(screen.getByRole("radio", { name: "Created at" }))
    expect(screen.getByRole("radio", { name: /Newest first/ })).toBeChecked()
    expect(order()).toEqual(["row-g7", "row-g4", "row-g2"])
    fireEvent.click(screen.getByRole("radio", { name: /Oldest first/ }))
    expect(order()).toEqual(["row-g2", "row-g4", "row-g7"])
    expect(screen.getByRole("radio", { name: /Oldest first/ })).toBeChecked()
  })

  it("shows skeletons while loading", () => {
    renderWithData(<TaskList projectId="garden" />, fixedSource(null))
    expect(screen.getByLabelText("Loading tasks")).toHaveAttribute("aria-busy", "true")
  })

  it("shows an empty state for a project without tasks", async () => {
    const empty = {
      projects: [{ id: "garden", name: "Garden Planner", area: null, type: null, stage: null }],
      tasks: [],
      docs: [],
    }
    renderWithData(<TaskList projectId="garden" />, fixedSource(empty))
    expect(await screen.findByText("No tasks in this project yet")).toBeInTheDocument()
  })
})

describe("Project page", () => {
  it("reads the project from ?id= and links its tabs", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden"
    renderWithData(<ProjectPage tab="list" />)
    expect(await screen.findByRole("heading", { level: 1, name: "Garden Planner" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("link", { name: /^Docs/ })).toHaveAttribute("href", "/project/docs?id=garden")
  })

  it.each(["list", "graph", "docs"] as const)(
    "keeps the header uncapped and left-aligned on the %s tab, capping only Docs",
    async tab => {
      navigation.pathname = tab === "list" ? "/project" : `/project/${tab}`
      navigation.search = "id=garden"
      const { container } = renderWithData(<ProjectPage tab={tab} />)
      const title = await screen.findByRole("heading", { level: 1, name: "Garden Planner" })
      const tabBar = screen.getByRole("navigation", { name: "Project views" })
      const header = tabBar.closest("header")!
      // Neither the title nor the tab bar, nor anything around them, may be capped or centred: they
      // would move between tabs.
      for (const start of [title, tabBar]) {
        for (let el: HTMLElement | null = start; el && el !== container; el = el.parentElement) {
          expect(el.className).not.toMatch(/\b(mx-auto|max-w-)/)
        }
      }
      const content = header.nextElementSibling as HTMLElement
      expect(content.className).not.toMatch(/\bmx-auto\b/)
      if (tab === "docs") expect(content).toHaveClass("max-w-5xl")
      else expect(content.className).not.toMatch(/\bmax-w-/)
    },
  )

  it("keeps Hide done and Show closed blockers per project when switching tabs", async () => {
    const source = createDemoSource()
    const page = (tab: "list" | "graph") => (
      <SourceProvider source={source}>
        <DataProvider>
          <ViewOptionsProvider>
            <ProjectPage tab={tab} />
          </ViewOptionsProvider>
        </DataProvider>
      </SourceProvider>
    )
    navigation.pathname = "/project"
    navigation.search = "id=garden"
    const { rerender } = render(page("list"))
    fireEvent.click(await screen.findByRole("button", { name: "Sort" }))
    fireEvent.click(screen.getByRole("radio", { name: "Due date" }))
    fireEvent.click(screen.getByRole("radio", { name: /Latest first/ }))
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Hide done" }))

    navigation.pathname = "/project/graph"
    rerender(page("graph"))
    const showClosed = () => screen.getByRole("checkbox", { name: /Show closed blockers/ })
    expect(showClosed()).toBeChecked()
    fireEvent.click(showClosed())

    navigation.pathname = "/project"
    rerender(page("list"))
    expect(screen.getByRole("button", { name: "Sort" })).toHaveAccessibleDescription("Sort by Due date · Latest first")
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    expect(screen.getByRole("checkbox", { name: "Hide done" })).toBeChecked()
    expect(screen.queryByRole("region", { name: /^done/ })).not.toBeInTheDocument()

    navigation.pathname = "/project/graph"
    rerender(page("graph"))
    expect(showClosed()).not.toBeChecked()

    // Another project has its own options.
    navigation.pathname = "/project"
    navigation.search = "id=recipes"
    rerender(page("list"))
    expect(await screen.findByRole("heading", { level: 1, name: "Recipe Box" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Sort" })).toHaveAccessibleDescription("Sort by Priority · Urgent first")
    fireEvent.click(screen.getByRole("button", { name: "Filters" }))
    expect(screen.getByRole("checkbox", { name: "Hide done" })).not.toBeChecked()
  })

  it("keeps the search text when switching tabs, and shows a focused closed blocker only while the focus lasts", async () => {
    const source = createDemoSource()
    const page = (tab: "list" | "graph") => (
      <SourceProvider source={source}>
        <DataProvider>
          <ViewOptionsProvider>
            <ProjectPage tab={tab} />
          </ViewOptionsProvider>
        </DataProvider>
      </SourceProvider>
    )
    const showClosed = () => screen.getByRole("checkbox", { name: /Show closed blockers/ })
    navigation.pathname = "/project"
    navigation.search = "id=garden"
    const { rerender } = render(page("list"))
    fireEvent.change(await screen.findByRole("searchbox", { name: "Search tasks by name" }), {
      target: { value: "frost" },
    })

    navigation.pathname = "/project/graph"
    rerender(page("graph"))
    fireEvent.click(showClosed())
    // Open in graph on a hidden closed blocker (Month grid component) shows its card...
    navigation.search = "id=garden&focus=g1a"
    rerender(page("graph"))
    expect(screen.getByRole("link", { name: /^Month grid component/ })).toBeInTheDocument()

    navigation.pathname = "/project"
    navigation.search = "id=garden"
    rerender(page("list"))
    expect(screen.getByRole("searchbox", { name: "Search tasks by name" })).toHaveValue("frost")
    expect(screen.queryByText("Rain forecast on the dashboard")).not.toBeInTheDocument()

    // ...for as long as that focus lasts; the saved choice stays off.
    navigation.pathname = "/project/graph"
    rerender(page("graph"))
    expect(showClosed()).not.toBeChecked()
    expect(screen.queryByRole("link", { name: /^Month grid component/ })).not.toBeInTheDocument()
  })

  it("says so when the project doesn't exist", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=nope"
    renderWithData(<ProjectPage tab="list" />)
    expect(await screen.findByText("Project not found")).toBeInTheDocument()
  })
})

describe("Project graph", () => {
  it("tells screen readers each card's lane, column and the tasks it waits on", async () => {
    renderWithData(<ProjectGraphView projectId="garden" />)
    const card = await screen.findByRole("link", { name: /Frost alerts on the phone/ })
    expect(card).toHaveAccessibleName(
      expect.stringContaining(
        "Lane Weather release: R0.2, After 2 steps. Waits on: Weather service client; Frost date markers.",
      ),
    )
    expect(screen.getByRole("link", { name: /^Store the API key/ })).toHaveAccessibleName(
      expect.stringContaining("Lane No milestone, Ready now."),
    )
  })
  it("names closed blockers apart from open ones, and shows a sub-task's parent", async () => {
    renderWithData(<ProjectGraphView projectId="garden" />)
    const printStyles = () => screen.getByRole("link", { name: /^Print styles for the calendar/ })
    await screen.findByRole("link", { name: /^Print styles for the calendar/ })
    expect(printStyles()).toHaveAccessibleName(
      expect.stringContaining("Lane No milestone, Ready now. Closed blockers: Month grid component."),
    )
    expect(printStyles()).not.toHaveAccessibleName(expect.stringContaining("Waits on"))
    expect(printStyles()).toHaveTextContent("in Planting calendar view")

    fireEvent.click(screen.getByRole("checkbox", { name: /Show closed blockers/ }))
    expect(printStyles()).toHaveAccessibleName(expect.stringContaining("Lane No milestone, Ready now."))
    expect(printStyles()).not.toHaveAccessibleName(expect.stringContaining("Closed blockers"))
    // Open blockers stay announced whatever the checkbox says.
    expect(screen.getByRole("link", { name: /^Frost alerts on the phone/ })).toHaveAccessibleName(
      expect.stringContaining("Waits on: Weather service client; Frost date markers."),
    )
  })

  it("scrolls to the task ?focus= names, focuses its card and highlights its border", async () => {
    navigation.pathname = "/project/graph"
    navigation.search = "id=garden&focus=g12"
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = jest.fn(function (this: Element) {
      scrolled.push(this)
    })
    renderWithData(<ProjectGraphView projectId="garden" />)
    const card = await screen.findByRole("link", { name: /^Frost alerts on the phone/ })
    await waitFor(() => expect(card).toHaveFocus())
    // The link itself, not its box: a milestone's lane can be taller than the window.
    expect(scrolled).toEqual([card])
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    expect(card).toHaveClass("border-amber-500")
    expect(screen.getByRole("link", { name: /^Weather service client/ })).not.toHaveClass("border-amber-500")
  })

  it("keeps a closed blocker ?focus= names on the graph while closed blockers are hidden", async () => {
    const source = createDemoSource()
    const graph = () => (
      <SourceProvider source={source}>
        <DataProvider>
          <ProjectGraphView projectId="garden" />
        </DataProvider>
      </SourceProvider>
    )
    navigation.pathname = "/project/graph"
    navigation.search = "id=garden"
    const { rerender } = render(graph())
    const showClosed = await screen.findByRole("checkbox", { name: /Show closed blockers/ })
    fireEvent.click(showClosed)
    expect(screen.queryByRole("link", { name: /^Month grid component/ })).not.toBeInTheDocument()

    navigation.search = "id=garden&focus=g1a"
    rerender(graph())
    expect(screen.getByRole("link", { name: /^Month grid component/ })).toHaveClass("border-amber-500")
    // The saved choice is untouched, and ticking and unticking it leaves the focused card in place.
    expect(showClosed).not.toBeChecked()
    fireEvent.click(showClosed)
    fireEvent.click(showClosed)
    expect(screen.getByRole("link", { name: /^Month grid component/ })).toBeInTheDocument()
  })

  it("leaves Show closed blockers alone for a focused closed milestone, whose lane shows anyway", async () => {
    const demo = createDemoSource()
    // Weather release done, with open sub-tasks: its lane shows whatever the checkbox says.
    const source: DataSource = {
      ...demo,
      loadWorkspace: async () => {
        const w = await demo.loadWorkspace()
        return { ...w, tasks: w.tasks.map(t => (t.id === "g10" ? { ...t, status: "done" as const } : t)) }
      },
    }
    const graph = () => (
      <SourceProvider source={source}>
        <DataProvider>
          <ProjectGraphView projectId="garden" />
        </DataProvider>
      </SourceProvider>
    )
    navigation.pathname = "/project/graph"
    navigation.search = "id=garden"
    const { rerender } = render(graph())
    const showClosed = await screen.findByRole("checkbox", { name: /Show closed blockers/ })
    fireEvent.click(showClosed)
    navigation.search = "id=garden&focus=g10"
    rerender(graph())
    expect(showClosed).not.toBeChecked()
    // Its lane header, shown although the milestone is done.
    expect(document.querySelector('[data-graph-task="g10"] a')).toHaveTextContent("Weather release: R0.2")
    expect(screen.queryByRole("link", { name: /^Month grid component/ })).not.toBeInTheDocument()
  })

  it("draws the arrow under the mouse thicker and in the link colour, naming both ends", async () => {
    const { container } = renderWithData(<ProjectGraphView projectId="garden" />)
    await screen.findByRole("link", { name: /^Frost alerts on the phone/ })
    const hit = container.querySelector('[data-edge="g11>g12"]')!
    expect(hit).toHaveTextContent("Frost alerts on the phone waits on Weather service client")
    const thick = () => container.querySelectorAll('path[stroke="var(--link)"][stroke-width="3"]')
    expect(thick()).toHaveLength(0)
    fireEvent.mouseEnter(hit)
    expect(thick()).toHaveLength(1)
    fireEvent.mouseLeave(hit)
    expect(thick()).toHaveLength(0)
  })

  it("says a blocker from another project is outside the graph, not ready", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadWorkspace: async () => {
        const w = await demo.loadWorkspace()
        // A Garden task waits on a Recipe Box task, which waits on another open Recipe Box task.
        const tasks = w.tasks.map(t =>
          t.id === "g2" ? { ...t, blockedBy: ["r1"] } : t.id === "r1" ? { ...t, blockedBy: ["r3"] } : t,
        )
        return { ...w, tasks }
      },
    }
    renderWithData(<ProjectGraphView projectId="garden" />, source)
    const external = await screen.findByRole("link", { name: /^Import recipes from a JSON export/ })
    expect(external).toHaveAccessibleName(
      expect.stringContaining("From Recipe Box: a blocker outside this project. Its own blockers aren't shown here."),
    )
    expect(external).not.toHaveAccessibleName(expect.stringContaining("Ready now"))
    expect(screen.getByRole("link", { name: /Fix watering reminders sent twice/ })).toHaveAccessibleName(
      expect.stringContaining("After 1 step. Waits on: Import recipes from a JSON export."),
    )
  })
})

describe("Dashboard", () => {
  it("opens a status's tasks in a panel from its slice or legend entry, and closes it", async () => {
    renderWithData(<Dashboard />)
    // No panel until a status is chosen.
    fireEvent.click(await screen.findByTestId("slice-merged"))
    const panel = screen.getByRole("region", { name: "Tasks with status merged" })
    expect(within(panel).getByText("Plant catalogue import")).toBeInTheDocument()
    expect(within(panel).getByText("Menu page with allergens")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^merged/ })).toHaveAttribute("aria-pressed", "true")

    fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "bakery" } })
    expect(within(panel).queryByText("Plant catalogue import")).not.toBeInTheDocument()

    // Clicking the open status again closes the panel.
    fireEvent.click(screen.getByRole("button", { name: /^merged/ }))
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
  })

  it("closes the panel and clears the selection with the x button", async () => {
    renderWithData(<Dashboard />)
    fireEvent.click(await screen.findByRole("button", { name: /^todo/ }))
    expect(screen.getByRole("region", { name: "Tasks with status todo" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Close the list" }))
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^todo/ })).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByRole("button", { name: /^All/ })).not.toBeInTheDocument()
  })

  it("leaves out the status pill in the slice panel, where the status is already clear", async () => {
    renderWithData(<Dashboard />)
    fireEvent.click(await screen.findByTestId("slice-merged"))
    const panel = screen.getByRole("region", { name: "Tasks with status merged" })
    // Only the panel's header pill says "merged"; the rows don't repeat it.
    expect(within(panel).getAllByText("merged")).toHaveLength(1)
  })

  it("doesn't reopen a status that the chosen project doesn't have when switching back", async () => {
    renderWithData(<Dashboard />)
    fireEvent.click(await screen.findByRole("button", { name: /^released/ }))
    const project = screen.getByRole("combobox", { name: "Project" })
    expect(screen.getByRole("region", { name: "Tasks with status released" })).toBeInTheDocument()

    fireEvent.change(project, { target: { value: "homelab" } })
    fireEvent.change(project, { target: { value: "all" } })
    expect(screen.queryByRole("region", { name: /^Tasks with status/ })).not.toBeInTheDocument()
  })

  it("splits due soon into overdue and next 7 days", async () => {
    renderWithData(<Dashboard />)
    expect(await screen.findByText(/^Overdue · \d+$/)).toBeInTheDocument()
    expect(screen.getByText(/^Next 7 days · \d+$/)).toBeInTheDocument()
  })
})

describe("App shell", () => {
  it("shows a load error with a retry that loads again", async () => {
    const loadWorkspace = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("No Notion token in the Keychain"))
      .mockImplementation(() => createDemoSource().loadWorkspace())
    const source: DataSource = {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace,
      loadTaskContent: jest.fn(),
      loadTaskComments: jest.fn(),
    }
    renderWithData(<AppShell>page</AppShell>, source)

    expect(await screen.findByRole("alert")).toHaveTextContent("No Notion token in the Keychain")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("link", { name: /Garden Planner/ })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(loadWorkspace).toHaveBeenCalledTimes(2)
  })

  it("marks the demo, and opens the task modal from ?task=", async () => {
    navigation.search = "task=g1"
    renderWithData(<AppShell>page</AppShell>)
    expect(screen.getByText("Demo · made-up data")).toBeInTheDocument()
    expect(await screen.findByRole("dialog", { name: "Planting calendar view" })).toBeInTheDocument()
  })

  it("links the demo back to the product page at the site root, outside its base path", () => {
    renderWithData(<AppShell>page</AppShell>)
    expect(screen.getByRole("link", { name: "← About Scorcio" })).toHaveAttribute("href", "/")
  })

  it("groups the projects in the sidebar by Area", async () => {
    renderWithData(<AppShell>page</AppShell>)
    fireEvent.click(screen.getByRole("button", { name: "All" })) // Home lab is backlog, hidden by default
    const portfolio = await screen.findByRole("group", { name: "Portfolio" })
    expect(
      within(portfolio)
        .getAllByRole("link")
        .map(l => l.textContent),
    ).toEqual([expect.stringContaining("Garden Planner"), expect.stringContaining("Recipe Box")])
    expect(within(screen.getByRole("group", { name: "Freelance" })).getByRole("link")).toHaveTextContent(
      "Bakery website",
    )
    expect(within(screen.getByRole("group", { name: "AI & GitHub" })).getByRole("link")).toHaveTextContent("Home lab")
  })

  it("says Loading from Notion for the Notion source", () => {
    renderWithData(<AppShell>page</AppShell>, { ...fixedSource(null), kind: "notion" })
    expect(screen.getByText("Loading from Notion…")).toBeInTheDocument()
    expect(screen.queryByText("Demo · made-up data")).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "← About Scorcio" })).not.toBeInTheDocument()
  })
})

describe("Dependency badge", () => {
  it("shows Blocked? and N+ when Notion returned only part of a list", () => {
    const { rerender } = render(
      <DependencyBadge blockedByOpen={0} blockingCount={25} blockedByPartial blockingPartial />,
    )
    expect(screen.getByText("Blocked?")).toBeInTheDocument()
    expect(screen.getByText("Blocking 25+")).toBeInTheDocument()
    rerender(<DependencyBadge blockedByOpen={1} blockingCount={0} blockedByPartial />)
    expect(screen.getByText("Blocked")).toBeInTheDocument()
    expect(screen.queryByText("Blocked?")).not.toBeInTheDocument()
  })
})

describe("Task window", () => {
  /** The demo data, with g4's blockers (g1, g3) done and its Blocked by list partial. */
  const partialBlockers = (): DataSource => {
    const demo = createDemoSource()
    return {
      ...demo,
      loadWorkspace: async () => {
        const w = await demo.loadWorkspace()
        const tasks = w.tasks.map(t =>
          t.id === "g4"
            ? { ...t, blockedByTruncated: true }
            : t.id === "g1" || t.id === "g3" || t.id === "g11"
              ? { ...t, status: "done" as const }
              : t,
        )
        return { ...w, tasks }
      },
    }
  }

  it("shows the time spent, and loads the time log only when its panel opens", async () => {
    const demo = createDemoSource()
    const loadTaskTimeLog = jest.fn((id: string) => demo.loadTaskTimeLog(id))
    renderWithData(<TaskWindow taskId="g1" />, { ...demo, loadTaskTimeLog })
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    // g1's made-up entries: 35 + 95 + 50 + 45 minutes.
    expect(screen.getByText("3 h 45 min")).toBeInTheDocument()
    expect(loadTaskTimeLog).not.toHaveBeenCalled()
    fireEvent.click(within(rail).getByRole("button", { name: /Time log/ }))
    const panel = screen.getByRole("region", { name: "Time log" })
    expect(await within(panel).findByText("1 h 35 min")).toBeInTheDocument()
    expect(within(panel).getAllByRole("listitem")).toHaveLength(4)
    expect(loadTaskTimeLog).toHaveBeenCalledTimes(1)
  })

  it("says when the time log couldn't load, with its own Try again", async () => {
    const demo = createDemoSource()
    const loadTaskTimeLog = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
      .mockImplementation((id: string) => demo.loadTaskTimeLog(id))
    renderWithData(<TaskWindow taskId="g1" />, { ...demo, loadTaskTimeLog })
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    fireEvent.click(within(rail).getByRole("button", { name: /Time log/ }))
    const panel = screen.getByRole("region", { name: "Time log" })
    expect(await within(panel).findByRole("alert")).toHaveTextContent("rate_limited")
    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }))
    expect(await within(panel).findByText("1 h 35 min")).toBeInTheDocument()
  })

  describe("Time log panel", () => {
    const log = (source: "Claude" | "Codex") => ({
      entries: [{ id: "e1", start: "2026-12-08T10:00:00", minutes: 30, source }],
      truncated: false,
    })
    const openPanel = async (loadTaskTimeLog: jest.Mock) => {
      renderWithData(<TaskWindow taskId="g1" />, { ...createDemoSource(), loadTaskTimeLog })
      const rail = await screen.findByRole("toolbar", { name: "Side panels" })
      const button = within(rail).getByRole("button", { name: /Time log/ })
      fireEvent.click(button)
      return { button, panel: () => screen.getByRole("region", { name: "Time log" }) }
    }

    it("loads again each time it opens, so an edit that keeps the total shows up", async () => {
      const loadTaskTimeLog = jest.fn().mockResolvedValueOnce(log("Claude")).mockResolvedValue(log("Codex"))
      const { button, panel } = await openPanel(loadTaskTimeLog)
      expect(await within(panel()).findByText("Claude")).toBeInTheDocument()
      fireEvent.click(button) // close
      fireEvent.click(button) // open again
      expect(await within(panel()).findByText("Codex")).toBeInTheDocument()
      expect(loadTaskTimeLog).toHaveBeenCalledTimes(2)
    })

    it("keeps the entries when a reload fails, says so, and Try again loads them again", async () => {
      const loadTaskTimeLog = jest
        .fn()
        .mockResolvedValueOnce(log("Claude"))
        .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
        .mockResolvedValue(log("Codex"))
      const { button, panel } = await openPanel(loadTaskTimeLog)
      expect(await within(panel()).findByText("Claude")).toBeInTheDocument()
      fireEvent.click(button)
      fireEvent.click(button)
      expect(await within(panel()).findByRole("alert")).toHaveTextContent("Couldn't update the time log")
      expect(within(panel()).getByText("Claude")).toBeInTheDocument()
      fireEvent.click(within(panel()).getByRole("button", { name: "Try again" }))
      expect(await within(panel()).findByText("Codex")).toBeInTheDocument()
      expect(within(panel()).queryByRole("alert")).not.toBeInTheDocument()
    })

    it("moves focus to the panel when Try again goes away, and announces the load", async () => {
      const loadTaskTimeLog = jest
        .fn()
        .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
        .mockResolvedValue({ entries: [], truncated: false })
      const { panel } = await openPanel(loadTaskTimeLog)
      fireEvent.click(await within(panel()).findByRole("button", { name: "Try again" }))
      expect(document.activeElement).toBe(panel())
      expect(within(panel()).getByRole("status")).toHaveTextContent("Loading the time log")
      expect(await within(panel()).findByText("No time logged yet.")).toBeInTheDocument()
      expect(within(panel()).getByRole("status")).toHaveTextContent("0 time entries")
    })
  })

  it("says when the dependencies are only partly known, and doesn't claim the blockers are done", async () => {
    renderWithData(<TaskWindow taskId="g4" />, partialBlockers())
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    fireEvent.click(within(rail).getByRole("button", { name: /Dependencies/ }))
    const panel = screen.getByRole("region", { name: "Dependencies" })
    expect(within(panel).getByRole("note")).toHaveTextContent("only part of this task's dependencies")
    expect(within(panel).getByText("(status unknown)")).toBeInTheDocument()
    expect(within(panel).queryByText("(all done)")).not.toBeInTheDocument()
  })

  it("links the Dependencies panel to the task's card in the Graph tab, when the graph shows it", async () => {
    const { unmount } = renderWithData(<TaskWindow taskId="g4" />)
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    fireEvent.click(within(rail).getByRole("button", { name: /Dependencies/ }))
    expect(
      within(screen.getByRole("region", { name: "Dependencies" })).getByRole("link", { name: "Open in graph" }),
    ).toHaveAttribute("href", "/project/graph?id=garden&focus=g4")
    unmount()

    // A done task that blocks nothing open has no card.
    renderWithData(<TaskWindow taskId="g9" />)
    fireEvent.click(
      within(await screen.findByRole("toolbar", { name: "Side panels" })).getByRole("button", { name: /Dependencies/ }),
    )
    const panel = screen.getByRole("region", { name: "Dependencies" })
    expect(within(panel).getByText("No dependencies.")).toBeInTheDocument()
    expect(within(panel).queryByRole("link", { name: "Open in graph" })).not.toBeInTheDocument()
  })

  it("toggles side panels from the icons on its right edge", async () => {
    renderWithData(<TaskWindow taskId="g1" />)
    expect(await screen.findByRole("region", { name: "Comments" })).toBeInTheDocument()
    const rail = screen.getByRole("toolbar", { name: "Side panels" })

    fireEvent.click(within(rail).getByRole("button", { name: /Status history/ }))
    const history = screen.getByRole("region", { name: "Status history" })
    expect(await within(history).findByText("in progress")).toBeInTheDocument()

    fireEvent.click(within(rail).getByRole("button", { name: /GitHub/ }))
    expect(screen.getByText("feat/planting-calendar")).toBeInTheDocument()

    fireEvent.click(within(rail).getByRole("button", { name: /Comments/ }))
    expect(screen.queryByRole("region", { name: "Comments" })).not.toBeInTheDocument()
  })

  it("lists the project's docs under Linked docs, each opening the doc's window in place of the task", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden&task=g1"
    renderWithData(<TaskWindow taskId="g1" />)
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    fireEvent.click(within(rail).getByRole("button", { name: /Linked docs/ }))
    const panel = screen.getByRole("region", { name: "Linked docs" })
    const links = within(panel).getAllByRole("link")
    expect(links).toHaveLength(4)
    expect(within(panel).getByRole("link", { name: "Planting calendar spec" })).toHaveAttribute(
      "href",
      "/project?id=garden&doc=d-garden-spec",
    )
    // The demo has no Notion pages to open.
    expect(screen.queryByRole("link", { name: /in Notion/ })).not.toBeInTheDocument()
  })

  it("links the task to Notion in the Notion build, and its docs to their windows", async () => {
    renderWithData(<TaskWindow taskId="g1" />, { ...createDemoSource(), kind: "notion" })
    expect(await screen.findByRole("link", { name: "Open Planting calendar view in Notion" })).toHaveAttribute(
      "href",
      "https://app.notion.com/p/g1",
    )
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Side panels" })).getByRole("button", { name: /Linked docs/ }),
    )
    const doc = within(screen.getByRole("region", { name: "Linked docs" })).getByRole("link", {
      name: "Planting calendar spec",
    })
    expect(doc).toHaveAttribute("href", "/?doc=d-garden-spec")
    expect(doc).not.toHaveAttribute("target")
  })

  it("moves focus into a panel just opened, and back to its toolbar button when closed from inside", async () => {
    renderWithData(<TaskWindow taskId="g1" />)
    const rail = await screen.findByRole("toolbar", { name: "Side panels" })
    const button = within(rail).getByRole("button", { name: /GitHub/ })
    button.focus()
    fireEvent.click(button)
    const panel = screen.getByRole("region", { name: "GitHub" })
    await waitFor(() => expect(panel).toHaveFocus())

    fireEvent.click(within(panel).getByRole("button", { name: "Close GitHub" }))
    await waitFor(() => expect(button).toHaveFocus())
    expect(screen.queryByRole("region", { name: "GitHub" })).not.toBeInTheDocument()

    // Closed from the toolbar: focus stays on the button.
    const comments = within(rail).getByRole("button", { name: /Comments/ })
    comments.focus()
    fireEvent.click(comments)
    await act(() => new Promise(r => requestAnimationFrame(r)))
    expect(comments).toHaveFocus()
  })

  it("keeps the close button while loading; closing a task opened by URL replaces the URL", () => {
    navigation.search = "task=g1"
    renderWithData(<TaskWindow taskId="g1" />, fixedSource(null))
    fireEvent.click(screen.getByRole("button", { name: "Close (Esc)" }))
    expect(navigation.replace).toHaveBeenCalledWith("/", { scroll: false })
    expect(navigation.back).not.toHaveBeenCalled()
  })

  it("loads the body separately and names each checklist checkbox with its text", async () => {
    renderWithData(<TaskWindow taskId="g1" />)
    expect(await screen.findByRole("checkbox", { name: "Month grid layout" })).toBeChecked()
    expect(screen.getByRole("checkbox", { name: "Print styles" })).not.toBeChecked()
  })

  it("draws the page body: headings, nested lists, a table, code and links", async () => {
    renderWithData(<TaskWindow taskId="g1" />)
    const body = within(await screen.findByRole("region", { name: "Description" }))
    // A Notion heading 2 is an h4: the window's title is the h2, the page's headings start at h3.
    expect(await body.findByRole("heading", { level: 4, name: "Data" })).toBeInTheDocument()
    expect(body.getByText("sowing and harvest windows").tagName).toBe("STRONG")
    // The sub-item sits in a list inside the first item.
    const items = body.getAllByRole("listitem")
    const sub = body.getByText("Sowing and harvest months per variety")
    expect(items[0]).toContainElement(sub)
    expect(body.getByRole("columnheader", { name: "Window" })).toBeInTheDocument()
    expect(body.getByRole("cell", { name: "Amber" })).toBeInTheDocument()
    expect(body.getByText("const weeks = monthGrid(year, month)").tagName).toBe("CODE")
    const link = body.getByRole("link", { name: "plant catalogue" })
    expect(link).toHaveAttribute("href", "https://example.com/catalogue")
    expect(link).toHaveAttribute("rel", "noreferrer")
    expect(body.getByText("3/5")).toBeInTheDocument()
  })

  it("draws a toggle heading folded, its content opening under it", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadTaskContent: async id => ({
        ...(await demo.loadTaskContent(id))!,
        body: [
          {
            kind: "heading",
            level: 1,
            text: [{ text: "Implementation notes" }],
            toggleable: true,
            children: [{ kind: "paragraph", text: [{ text: "Hidden at first" }], children: [] }],
          },
        ],
      }),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    const heading = await screen.findByRole("heading", { level: 3, name: "Implementation notes" })
    const details = heading.closest("details")
    expect(details).not.toBeNull()
    expect(details).not.toHaveAttribute("open")
    expect(details).toContainElement(screen.getByText("Hidden at first"))
  })

  it("names a block it doesn't draw and says the body is incomplete when Notion had more", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadTaskContent: async id => ({
        ...(await demo.loadTaskContent(id))!,
        body: [{ kind: "unsupported", type: "video" }],
        bodyTruncated: true,
      }),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    expect(await screen.findByText(/A video isn't shown here: open the page in Notion/)).toBeInTheDocument()
    expect(screen.getByText(/This page is longer than the dashboard reads/)).toBeInTheDocument()
  })

  it("isolates an uploaded static preview and keeps the original block link outside it", () => {
    const href = "https://app.notion.com/p/g1#b2"
    render(<PageBody blocks={[{ kind: "html", src: "/preview", href }]} />)
    const frame = screen.getByTitle("Static HTML preview")
    expect(frame).toHaveAttribute("sandbox", "")
    expect(frame).toHaveAttribute("src", "/preview")
    expect(frame).toHaveAttribute("referrerpolicy", "no-referrer")
    expect(frame).not.toHaveAttribute("srcdoc")
    expect(screen.getByRole("link", { name: "Embed: open in Notion" })).toHaveAttribute("href", href)
  })

  it("keeps rich captions and the exact Notion link on failure, and resets for another image", () => {
    const href = "https://app.notion.com/p/g1#b2"
    const image = { kind: "image", href, caption: [{ text: "Spring", bold: true }] } as const
    const draw = (src?: string) => <PageBody blocks={[{ ...image, caption: [...image.caption], src }]} />
    const { container, rerender } = render(draw("/one"))
    fireEvent.error(container.querySelector("img")!)
    expect(screen.getByRole("link", { name: "Image: open in Notion" })).toHaveAttribute("href", href)
    expect(container.querySelector("figcaption strong")).toHaveTextContent("Spring")
    rerender(draw("/two"))
    expect(container.querySelector("img")).toHaveAttribute("src", "/two")
    rerender(draw())
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByRole("link")).toHaveAttribute("href", href)
  })

  it("draws a level-4 heading, and images, embeds and sub-pages as lines that link to Notion", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadTaskContent: async id => ({
        ...(await demo.loadTaskContent(id))!,
        body: [
          { kind: "heading", level: 4, text: [{ text: "Fine print" }], children: [] },
          { kind: "inNotion", what: "image", href: "https://app.notion.com/p/g1#b1" },
          { kind: "inNotion", what: "sub-page", href: "https://app.notion.com/p/s1", title: "Seed list" },
          { kind: "inNotion", what: "embed" },
        ],
      }),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    expect(await screen.findByRole("heading", { level: 6, name: "Fine print" })).toBeInTheDocument()
    const image = screen.getByRole("link", { name: "Image: open in Notion" })
    expect(image).toHaveAttribute("href", "https://app.notion.com/p/g1#b1")
    expect(image).toHaveAttribute("target", "_blank")
    expect(screen.getByRole("link", { name: "Sub-page “Seed list”: open in Notion" })).toHaveAttribute(
      "href",
      "https://app.notion.com/p/s1",
    )
    // Without a link (the demo has no Notion pages), the line still says what is there.
    expect(screen.getByText("Embed: shown in Notion only")).toBeInTheDocument()
  })

  it("says part of the body couldn't be read when a read failed, not that the page is too long", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadTaskContent: async id => ({
        ...(await demo.loadTaskContent(id))!,
        bodyTruncated: true,
        bodyReadFailed: true,
      }),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    expect(await screen.findByText(/Part of this page couldn't be read from Notion/)).toBeInTheDocument()
    expect(screen.queryByText(/longer than the dashboard reads/)).not.toBeInTheDocument()
  })

  it("still shows the properties when the body fails to load", async () => {
    const source: DataSource = {
      ...createDemoSource(),
      loadTaskContent: () => Promise.reject(new DataSourceError("Notion returned an error (rate_limited).")),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    expect(await screen.findByText(/Couldn't load the description: Notion returned an error/)).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Planting calendar view" })).toBeInTheDocument()
  })

  it("builds the demo data from the viewer's day, after load", async () => {
    jest.useFakeTimers({ now: new Date(2030, 0, 15, 12, 0) })
    try {
      renderWithData(<TaskWindow taskId="g2" />)
      // g2 is due two days before "today".
      expect(await screen.findByText("13 Jan")).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
    }
  })

  it("shows the load error and a retry inside the dialog, keeping the task URL", async () => {
    navigation.search = "task=g1"
    const loadWorkspace = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("No Notion token in the Keychain"))
      .mockImplementation(() => createDemoSource().loadWorkspace())
    const source: DataSource = { ...createDemoSource(), kind: "notion", loadWorkspace }
    renderWithData(<AppShell>page</AppShell>, source)

    const dialog = await screen.findByRole("dialog", { name: "Couldn't load the task" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent("No Notion token in the Keychain")
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("dialog", { name: "Planting calendar view" })).toBeInTheDocument()
    expect(navigation.replace).not.toHaveBeenCalled()
    expect(navigation.back).not.toHaveBeenCalled()
  })

  it("one Try again brings back the whole task when the workspace and the content both failed", async () => {
    navigation.search = "task=g1"
    const demo = createDemoSource()
    const noToken = () => Promise.reject(new DataSourceError("No Notion token in the Keychain"))
    const source: DataSource = {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace: jest
        .fn()
        .mockImplementationOnce(noToken)
        .mockImplementation(() => demo.loadWorkspace()),
      loadTaskContent: jest
        .fn()
        .mockImplementationOnce(noToken)
        .mockImplementation(id => demo.loadTaskContent(id)),
      loadTaskComments: id => demo.loadTaskComments(id),
    }
    renderWithData(<AppShell>page</AppShell>, source)

    const dialog = await screen.findByRole("dialog", { name: "Couldn't load the task" })
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("checkbox", { name: "Month grid layout" })).toBeInTheDocument()
    expect(screen.queryByText(/Couldn't load the description/)).not.toBeInTheDocument()
    expect(source.loadTaskContent).toHaveBeenCalledTimes(2)
  })

  it("retries only the content when only the content failed", async () => {
    const demo = createDemoSource()
    const loadWorkspace = jest.fn(() => demo.loadWorkspace())
    const source: DataSource = {
      kind: "notion",
      loadDocContent: jest.fn(),
      loadTaskTimeLog: jest.fn(),
      loadWorkspace,
      loadTaskContent: jest
        .fn()
        .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
        .mockImplementation(id => demo.loadTaskContent(id)),
      loadTaskComments: id => demo.loadTaskComments(id),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    const alert = await screen.findByText(/Couldn't load the description: Notion returned an error/)
    fireEvent.click(within(alert.closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("checkbox", { name: "Month grid layout" })).toBeInTheDocument()
    expect(loadWorkspace).toHaveBeenCalledTimes(1)
  })

  it("says when the page or its comments are longer than the source reads", async () => {
    const demo = createDemoSource()
    const source: DataSource = {
      ...demo,
      loadTaskContent: async id => ({
        ...(await demo.loadTaskContent(id)),
        bodyTruncated: true,
        commentsTruncated: true,
      }),
    }
    renderWithData(<TaskWindow taskId="g1" />, source)
    expect(await screen.findByText(/This page is longer than the dashboard reads/)).toBeInTheDocument()
    expect(screen.getByText(/This task has more comments than the dashboard reads/)).toBeInTheDocument()
  })

  it("shows a message for a task that doesn't exist", async () => {
    renderWithData(<TaskWindow taskId="nope" />)
    expect(await screen.findByRole("heading", { name: "Task not found" })).toBeInTheDocument()
    // Full width, so the x is in the top right corner like in the other states (jsdom has no layout).
    expect(screen.getByRole("button", { name: "Close (Esc)" }).parentElement).toHaveClass("w-full")
  })
})

describe("Modal", () => {
  it("takes focus, closes on Esc and gives focus back to the opener", () => {
    navigation.search = "task=t"
    const opener = document.createElement("button")
    document.body.append(opener)
    opener.focus()

    const { unmount } = render(
      <Modal labelledBy="t">
        <h2 id="t">A task</h2>
      </Modal>,
    )
    const dialog = screen.getByRole("dialog", { name: "A task" })
    expect(dialog).toHaveFocus()

    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(navigation.replace).toHaveBeenCalledWith("/", { scroll: false })

    act(() => unmount())
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it("closes on Esc when focus is outside the dialog", () => {
    const outside = document.createElement("button")
    document.body.append(outside)
    render(
      <Modal labelledBy="t">
        <h2 id="t">A task</h2>
      </Modal>,
    )
    outside.focus()
    fireEvent.keyDown(outside, { key: "Escape" })
    expect(navigation.replace).toHaveBeenCalledTimes(1)
    outside.remove()
  })

  it("goes back in history when the entry before is the same page without the task", () => {
    navigation.search = "task=t"
    stubHistory("/", "/?task=t")
    render(
      <Modal labelledBy="t">
        <h2 id="t">A task</h2>
      </Modal>,
    )
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(navigation.back).toHaveBeenCalledTimes(1)
    expect(navigation.replace).not.toHaveBeenCalled()
  })
})

describe("closing the task modal: back or replace", () => {
  it("goes back to the same page without a task", () => {
    stubHistory("/", "/?task=t")
    expect(previousEntryIsSamePage()).toBe(true)
    // Parameter order doesn't matter.
    stubHistory("/project?id=a&x=1", "/project?x=1&task=t&id=a")
    expect(previousEntryIsSamePage()).toBe(true)
  })

  it("goes back to the task that opened this one (a subtask or dependency on top)", () => {
    stubHistory("/project?id=a", "/project?id=a&task=s", "/project?id=a&task=t")
    expect(previousEntryIsSamePage()).toBe(true)
  })

  it("goes back to the task whose Linked docs opened this doc", () => {
    stubHistory("/project?id=a", "/project?id=a&task=t", "/project?id=a&doc=d")
    expect(previousEntryIsSamePage()).toBe(true)
    stubHistory("/project/docs?id=a&doc=d") // a shared link to a doc
    expect(previousEntryIsSamePage()).toBe(false)
  })

  it("replaces after a shared link or when another page is before", () => {
    stubHistory("/?task=t") // first entry of the tab
    expect(previousEntryIsSamePage()).toBe(false)
    stubHistory("/project?id=a", "/?task=t")
    expect(previousEntryIsSamePage()).toBe(false)
    stubHistory("/project?id=a&task=s", "/?task=t")
    expect(previousEntryIsSamePage()).toBe(false)
  })

  it("stays right after closing and pressing Forward (the entry before is still the page)", () => {
    // Open by link: [/, /?task=t]. Close goes back to /. Forward returns to /?task=t: same entries.
    stubHistory("/", "/?task=t")
    expect(previousEntryIsSamePage()).toBe(true)
  })

  it("replaces when the browser has no Navigation API", () => {
    expect(previousEntryIsSamePage()).toBe(false)
  })

  it("goes back only to an entry of the same app tab (two tabs on one project)", () => {
    stubTabHistory(["/project?id=a", "one"], ["/project?id=a&task=t", "one"])
    expect(previousEntryIsSamePage()).toBe(true)
    // The task was open in tab one; a switch to tab two and back put tab two's entry before it.
    stubTabHistory(["/project?id=a", "two"], ["/project?id=a&task=t", "one"])
    expect(previousEntryIsSamePage()).toBe(false)
    // Whose the entry before is isn't known: replace, never go back into another tab.
    stubTabHistory(["/project?id=a", undefined], ["/project?id=a&task=t", "one"])
    expect(previousEntryIsSamePage()).toBe(false)
  })
})

describe("Doc window", () => {
  it("opens from ?doc= over any page, and a task in the same URL wins", async () => {
    navigation.pathname = "/project/docs"
    navigation.search = "id=garden&doc=d-garden-brief"
    const { unmount } = renderWithData(<AppShell>page</AppShell>)
    expect(await screen.findByRole("dialog", { name: "Project brief" })).toBeInTheDocument()
    unmount()

    navigation.search = "id=garden&doc=d-garden-brief&task=g1"
    renderWithData(<AppShell>page</AppShell>)
    expect(await screen.findByRole("dialog", { name: "Planting calendar view" })).toBeInTheDocument()
  })

  it("draws the doc's body, its type, Last edited and project, without Notion links in the demo", async () => {
    renderWithData(<DocWindow docId="d-garden-brief" />)
    expect(await screen.findByRole("heading", { level: 2, name: "Project brief" })).toBeInTheDocument()
    const body = await screen.findByRole("region", { name: "Doc" })
    expect(await within(body).findByRole("heading", { level: 3, name: "Why" })).toBeInTheDocument()
    expect(within(body).getByRole("heading", { level: 6, name: "Measurements" })).toBeInTheDocument()
    expect(within(body).getByRole("table")).toBeInTheDocument()
    expect(body.querySelectorAll("figure img")).toHaveLength(2)
    expect(within(body).getByText("Sub-page “Seed list”: shown in Notion only")).toBeInTheDocument()
    expect(screen.getByText("Brief")).toBeInTheDocument()
    expect(screen.getByText(/^Last edited /)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Garden Planner" })).toHaveAttribute("href", "/project/docs?id=garden")
    expect(screen.queryByRole("link", { name: /in Notion/ })).not.toBeInTheDocument()
  })

  it("links to the doc in Notion in the Notion build, and says a first read can take a while", async () => {
    const demo = createDemoSource()
    let answer!: (c: Awaited<ReturnType<DataSource["loadDocContent"]>>) => void
    const source: DataSource = {
      ...demo,
      kind: "notion",
      loadDocContent: () => new Promise(resolve => (answer = resolve)),
    }
    renderWithData(<DocWindow docId="d-garden-spec" />, source)
    expect(await screen.findByRole("link", { name: "Open Planting calendar spec in Notion" })).toHaveAttribute(
      "href",
      "https://app.notion.com/p/dgardenspec",
    )
    expect(screen.getByText(/Reading the doc from Notion/)).toBeInTheDocument()
    await act(async () => answer(await demo.loadDocContent("d-garden-spec")))
    expect(screen.getByRole("heading", { name: "Calendar view" })).toBeInTheDocument()
    expect(screen.queryByText(/Reading the doc from Notion/)).not.toBeInTheDocument()
  })

  it("moves focus into the dialog when it switches between a task and a doc, and back to the opener at the end", async () => {
    const shell = () => (
      <SourceProvider source={createDemoSource()}>
        <DataProvider>
          <AppShell>
            <button type="button">Opener</button>
          </AppShell>
        </DataProvider>
      </SourceProvider>
    )
    const { rerender } = render(shell())
    const opener = screen.getByRole("button", { name: "Opener" })
    opener.focus()

    navigation.search = "task=g1"
    rerender(shell())
    const task = await screen.findByRole("dialog", { name: "Planting calendar view" })
    expect(task).toHaveFocus()
    fireEvent.click(within(task).getByRole("button", { name: /Linked docs/ }))
    within(task).getByRole("link", { name: "Planting calendar spec" }).focus()

    navigation.search = "doc=d-garden-spec" // the Linked docs link was followed: it goes away
    rerender(shell())
    const doc = await screen.findByRole("dialog", { name: "Planting calendar spec" })
    expect(doc).toHaveFocus()
    within(doc).getByRole("button", { name: "Close (Esc)" }).focus()

    navigation.search = "task=g1" // the doc closed back to the task: its close button goes away
    rerender(shell())
    expect(await screen.findByRole("dialog", { name: "Planting calendar view" })).toHaveFocus()

    navigation.search = ""
    rerender(shell())
    await waitFor(() => expect(opener).toHaveFocus())
    // React work scheduled by the modal that just closed runs on the next task: let it run here, or
    // the next test's first click can land while it does and never reach React (seen in jsdom).
    await act(async () => await new Promise(r => setTimeout(r, 0)))
  })

  it("closes with × back to the page, without ?doc", async () => {
    navigation.pathname = "/project/docs"
    navigation.search = "id=garden&doc=d-garden-brief"
    renderWithData(<DocWindow docId="d-garden-brief" />)
    fireEvent.click(await screen.findByRole("button", { name: "Close (Esc)" }))
    expect(navigation.replace).toHaveBeenCalledWith("/project/docs?id=garden", { scroll: false })
  })

  it("says when the doc is gone, and when its body couldn't be loaded, with its own Try again", async () => {
    const { unmount } = renderWithData(<DocWindow docId="d-nope" />)
    expect(await screen.findByRole("heading", { name: "Doc not found" })).toBeInTheDocument()
    unmount()

    const demo = createDemoSource()
    const loadDocContent = jest
      .fn()
      .mockRejectedValueOnce(new DataSourceError("Notion returned an error (rate_limited)."))
      .mockImplementation((id: string) => demo.loadDocContent(id))
    renderWithData(<DocWindow docId="d-garden-log" />, { ...demo, loadDocContent })
    expect(await screen.findByText(/Couldn't load the doc: Notion returned an error/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("heading", { name: "No accounts" })).toBeInTheDocument()
  })

  it("says the doc is incomplete, and why", async () => {
    const demo = createDemoSource()
    const read = (bodyReadFailed: boolean): DataSource => ({
      ...demo,
      loadDocContent: async id => ({ ...(await demo.loadDocContent(id)), bodyTruncated: true, bodyReadFailed }),
    })
    const { unmount } = renderWithData(<DocWindow docId="d-garden-log" />, read(false))
    expect(await screen.findByText(/This doc is longer than the dashboard reads/)).toBeInTheDocument()
    unmount()
    renderWithData(<DocWindow docId="d-garden-log" />, read(true))
    expect(await screen.findByText(/Part of this doc couldn't be read from Notion/)).toBeInTheDocument()
  })
})

describe("Links in a description", () => {
  const known = "0123456789abcdef0123456789abcdef"
  const unknown = "fedcba9876543210fedcba9876543210"
  /** The demo data, plus a task whose ID looks like Notion's, so a Notion link can point at it. */
  const withNotionTask = (): DataSource => {
    const demo = createDemoSource()
    return {
      ...demo,
      loadWorkspace: async () => {
        const w = await demo.loadWorkspace()
        const g7 = w.tasks.find(t => t.id === "g7")!
        return { ...w, tasks: [...w.tasks, { ...g7, id: known, name: "A linked task" }] }
      },
    }
  }
  const blocks: BodyBlock[] = [
    {
      kind: "paragraph",
      text: [
        { text: "the linked task", href: `https://app.notion.com/p/${known}` },
        { text: " and " },
        { text: "a page Scorcio doesn't have", href: `https://app.notion.com/p/${unknown}` },
        { text: " and " },
        { text: "a block in the linked task", href: `https://app.notion.com/p/${known}#${unknown}` },
      ],
      children: [],
    },
  ]

  it("opens a task the app knows in its window, and any other page in the browser", async () => {
    navigation.pathname = "/project"
    navigation.search = "id=garden&task=g1"
    renderWithData(<PageBody blocks={blocks} />, withNotionTask())
    // A plain link until the workspace has loaded, then one to the task's window.
    const inApp = () => screen.getByRole("link", { name: "the linked task" })
    await waitFor(() => expect(inApp()).toHaveAttribute("href", `/project?id=garden&task=${known}`))
    expect(inApp()).not.toHaveAttribute("target")
    const outside = screen.getByRole("link", { name: "a page Scorcio doesn't have" })
    expect(outside).toHaveAttribute("href", `https://app.notion.com/p/${unknown}`)
    expect(outside).toHaveAttribute("target", "_blank")
    // Only Notion can scroll to a block, so that link stays one to Notion.
    expect(screen.getByRole("link", { name: "a block in the linked task" })).toHaveAttribute("target", "_blank")
  })
})
