"use client"

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
  type PointerEvent as ReactPointerEvent,
} from "react"
import {
  type BuiltinId,
  type NamedLayout,
  COLUMN_STORAGE_KEY,
  DEFAULT_COLUMNS,
  clampWidth,
  columnLayout,
  readColumns,
  type ColumnId,
  type ColumnSettings,
} from "@/lib/data/list-columns"

import type { Task, TaskField } from "@/lib/data/types"
import { LayoutPicker } from "./LayoutPicker"

let memory: string | null = null
function snapshot() {
  try {
    return memory ?? window.localStorage.getItem(COLUMN_STORAGE_KEY)
  } catch {
    return memory
  }
}
function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== COLUMN_STORAGE_KEY && event.key !== null) return
    try {
      if (event.storageArea !== window.localStorage) return
    } catch {
      return
    }
    memory = null
    notify()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener("list-columns", notify)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener("list-columns", notify)
  }
}
export function useListColumns(
  projectId: string,
  containerRef: RefObject<HTMLDivElement | null>,
  fields?: TaskField[],
) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null)
  const store = useMemo(() => readColumns(raw), [raw])
  const saved = store.projects[projectId] ?? store.global
  // Capture the current field order when a project or named snapshot is saved.
  const settings = useMemo(() => {
    const added = fields?.map(f => f.id).filter(id => !saved.order.includes(id)) ?? []
    return added.length ? { ...saved, order: [...saved.order, ...added] } : saved
  }, [fields, saved])
  // The fallback belongs to the store, so its notice survives a List remount too.
  const storageFailed = useSyncExternalStore(
    subscribe,
    () => memory !== null,
    () => false,
  )
  const [available, setAvailable] = useState(1024)
  const layout = useMemo(() => columnLayout(settings, available, fields), [settings, available, fields])
  useEffect(() => {
    if (!containerRef.current || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(entries => setAvailable(entries[0].contentRect.width))
    observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [containerRef])
  function save(next: typeof store) {
    const serialized = JSON.stringify(next)
    try {
      window.localStorage.setItem(COLUMN_STORAGE_KEY, serialized)
      memory = null
    } catch {
      memory = serialized
    }
    window.dispatchEvent(new Event("list-columns"))
  }
  return {
    settings,
    layout,
    storageFailed,
    layouts: store.layouts,
    saveLayouts(layouts: NamedLayout[]) {
      save({ ...store, layouts })
    },
    overridden: !!store.projects[projectId],
    move(id: ColumnId, target: ColumnId) {
      const moved = moveColumn({ ...settings, order: layout.order }, id, target)
      // Keep dormant fields in their slots when reordering the available ones.
      let i = 0
      const order = settings.order.map(key => (layout.catalog.has(key) ? moved.order[i++] : key))
      save({ ...store, projects: { ...store.projects, [projectId]: { ...settings, order } } })
    },
    change(next: ColumnSettings) {
      save({ ...store, projects: { ...store.projects, [projectId]: next } })
    },
    useGlobal() {
      const projects = { ...store.projects }
      delete projects[projectId]
      save({ ...store, projects })
    },
    saveGlobal() {
      const projects = { ...store.projects }
      delete projects[projectId]
      save({ ...store, global: settings, projects })
    },
  }
}
/** CSSOM preview avoids storage writes and row renders during a drag. */
export function writeColumnWidths(node: HTMLDivElement | null, widths: number[]) {
  node?.style.setProperty("--columns", [...widths.map(width => `${width}px`), "44px"].join(" "))
  node?.style.setProperty("--fields-width", `${widths.reduce((sum, width) => sum + width, 44)}px`)
}

type Controller = ReturnType<typeof useListColumns>
const Context = createContext<Controller | null>(null)
export const ListColumnsProvider = Context.Provider
export function useColumns() {
  const value = useContext(Context)
  if (!value) throw new Error("Missing List columns")
  return value
}
export function moveColumn(settings: ColumnSettings, id: ColumnId, target: ColumnId) {
  const order = settings.order.filter(c => c !== id)
  order.splice(settings.order.indexOf(target), 0, id)
  return { ...settings, order }
}
const buttonClass =
  "min-h-9 rounded border border-line px-2 text-sm hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500"
export function ColumnsButton() {
  const controller = useColumns()
  const { settings, change, layout } = controller
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) panel.current?.scrollIntoView?.({ block: "nearest" })
  }, [open])
  return (
    <div
      className="@md/list:relative"
      onKeyDown={e => {
        if (e.key === "Escape" && open) {
          e.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button ref={trigger} type="button" className={buttonClass} aria-expanded={open} onClick={() => setOpen(!open)}>
        Columns
      </button>
      {open && (
        <div
          ref={panel}
          role="region"
          aria-label="List columns"
          className="absolute right-0 z-30 mt-1 max-h-[70vh] w-[min(24rem,100cqw)] overflow-auto rounded-lg border border-line bg-card p-3 shadow-lg"
        >
          <p className="mb-2 text-sm">
            Task stays visible. {controller.overridden ? "Project settings" : "Global settings"}.
          </p>
          <LayoutPicker
            layouts={controller.layouts}
            saveLayouts={controller.saveLayouts}
            settings={settings}
            apply={change}
          />
          {controller.storageFailed && (
            <p role="status">Settings work for this session because browser storage is unavailable.</p>
          )}
          {layout.order.map((id, i) => {
            const column = layout.catalog.get(id)!
            return (
              <div key={id} className="flex items-center gap-1 py-1">
                <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-sm wrap-anywhere">
                  <input
                    type="checkbox"
                    checked={settings.visible.includes(id)}
                    onChange={e =>
                      change({
                        ...settings,
                        visible: e.target.checked ? [...settings.visible, id] : settings.visible.filter(c => c !== id),
                      })
                    }
                  />
                  {column.label}
                </label>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Move ${column.label} earlier`}
                  disabled={i === 0}
                  onClick={() => controller.move(id, layout.order[i - 1])}
                >
                  ←
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Move ${column.label} later`}
                  disabled={i === layout.order.length - 1}
                  onClick={() => controller.move(id, layout.order[i + 1])}
                >
                  →
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Reset ${column.label} width`}
                  onClick={() => {
                    const widths = { ...settings.widths }
                    delete widths[id]
                    change({ ...settings, widths })
                  }}
                >
                  Reset
                </button>
              </div>
            )
          })}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={buttonClass} onClick={() => change(DEFAULT_COLUMNS)}>
              Reset all columns
            </button>
            <button type="button" className={buttonClass} onClick={controller.saveGlobal}>
              Save as global defaults
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={!controller.overridden}
              onClick={controller.useGlobal}
            >
              Use global settings
            </button>
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setOpen(false)
                trigger.current?.focus()
              }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function ColumnHeading({ id, width, fit }: { id: ColumnId; width: number; fit: () => number }) {
  const { settings, change, layout, move } = useColumns()
  const start = useRef<{ x: number; width: number; value: number } | null>(null)
  const label = layout.catalog.get(id)!.label
  const resize = (n: number) => change({ ...settings, widths: { ...settings.widths, [id]: clampWidth(n) } })
  const resetPreview = (target: HTMLElement) =>
    writeColumnWidths(target.closest<HTMLDivElement>("[data-compact]"), layout.widths)
  const finishDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = start.current
    start.current = null
    if (!drag) return
    if (drag.value !== drag.width) resize(drag.value)
    else resetPreview(event.currentTarget)
  }
  return (
    <span
      className="relative flex h-full items-center"
      data-column={id}
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        e.preventDefault()
        const from = e.dataTransfer.getData("text/scorcio-column") as ColumnId
        if (layout.columns.includes(from)) move(from, id)
      }}
    >
      <span draggable onDragStart={e => e.dataTransfer.setData("text/scorcio-column", id)} className="cursor-grab pr-2">
        {label}
      </span>
      <span
        role="separator"
        aria-label={`Resize ${label}`}
        title="Drag to resize; double-click or Enter to fit; arrow keys to resize; Home to reset"
        aria-orientation="vertical"
        aria-valuemin={40}
        aria-valuemax={640}
        aria-valuenow={width}
        tabIndex={0}
        className="absolute inset-y-0 right-0 z-10 w-2 pointer-coarse:w-4 cursor-col-resize touch-none border-r border-line hover:bg-hover focus-visible:bg-hover"
        onDoubleClick={() => resize(fit())}
        onPointerDown={e => {
          if (e.button !== 0) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          start.current = { x: e.clientX, width, value: width }
        }}
        onPointerMove={e => {
          if (start.current) {
            start.current.value = clampWidth(start.current.width + e.clientX - start.current.x)
            const value = start.current.value
            writeColumnWidths(
              e.currentTarget.closest<HTMLDivElement>("[data-compact]"),
              layout.widths.map((w, index) => (layout.columns[index] === id ? value : w)),
            )
          }
        }}
        onPointerUp={finishDrag}
        onPointerCancel={event => {
          start.current = null
          resetPreview(event.currentTarget)
        }}
        onLostPointerCapture={finishDrag}
        onKeyDown={e => {
          if (["ArrowLeft", "ArrowRight", "Home", "Enter"].includes(e.key)) {
            e.preventDefault()
            if (e.key === "Home") {
              const widths = { ...settings.widths }
              delete widths[id]
              change({ ...settings, widths })
            } else resize(e.key === "Enter" ? fit() : width + (e.key === "ArrowLeft" ? -16 : 16))
          }
        }}
      />
    </span>
  )
}

export function ColumnCells({ cells, values }: { cells: Record<BuiltinId, ReactNode>; values: Task["fieldValues"] }) {
  const { layout } = useColumns()
  return layout.columns.map(id => (
    <div key={id} data-column={id}>
      {id in cells ? (
        cells[id as BuiltinId]
      ) : (
        <>
          <span className="sr-only">{layout.catalog.get(id)!.label} </span>
          {values?.[id as TaskField["id"]]}
        </>
      )}
    </div>
  ))
}
