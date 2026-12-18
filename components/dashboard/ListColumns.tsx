"use client"

import { createContext, useContext, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import {
  COLUMNS,
  COLUMN_STORAGE_KEY,
  DEFAULT_COLUMNS,
  clampWidth,
  readColumns,
  type ColumnId,
  type ColumnSettings,
} from "@/lib/data/list-columns"

let memory: string | null = null
function snapshot() {
  try {
    return memory ?? window.localStorage.getItem(COLUMN_STORAGE_KEY)
  } catch {
    return memory
  }
}
function subscribe(notify: () => void) {
  const onStorage = () => {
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
export function useListColumns(projectId: string) {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null)
  const store = useMemo(() => readColumns(raw), [raw])
  const settings = store.projects[projectId] ?? store.global
  const [storageFailed, setStorageFailed] = useState(false)
  function save(next: typeof store) {
    const serialized = JSON.stringify(next)
    try {
      window.localStorage.setItem(COLUMN_STORAGE_KEY, serialized)
      memory = null
      setStorageFailed(false)
    } catch {
      memory = serialized
      setStorageFailed(true)
    }
    window.dispatchEvent(new Event("list-columns"))
  }
  return {
    settings,
    storageFailed,
    overridden: !!store.projects[projectId],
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
  const { settings, change } = controller
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <div
      className="relative"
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
          role="region"
          aria-label="List columns"
          className="absolute right-0 z-30 mt-1 max-h-[70vh] w-[min(24rem,85vw)] overflow-auto rounded-lg border border-line bg-card p-3 shadow-lg"
        >
          <p className="mb-2 text-sm">
            Task stays visible. {controller.overridden ? "Project settings" : "Global settings"}.
          </p>
          {settings.order.map((id, i) => {
            const column = COLUMNS.find(c => c.id === id)!
            return (
              <div key={id} className="flex items-center gap-1 py-1">
                <label className="flex min-h-9 flex-1 items-center gap-2 text-sm">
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
                  onClick={() => change(moveColumn(settings, id, settings.order[i - 1]))}
                >
                  ←
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  aria-label={`Move ${column.label} later`}
                  disabled={i === settings.order.length - 1}
                  onClick={() => change(moveColumn(settings, id, settings.order[i + 1]))}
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
          {controller.storageFailed && (
            <p role="status">Settings work for this session; browser storage is unavailable.</p>
          )}
        </div>
      )}
    </div>
  )
}

export function ColumnHeading({ id, width, fit }: { id: ColumnId; width: number; fit: () => number }) {
  const { settings, change } = useColumns()
  const start = useRef<{ x: number; width: number } | null>(null)
  const label = COLUMNS.find(c => c.id === id)!.label
  const resize = (n: number) => change({ ...settings, widths: { ...settings.widths, [id]: clampWidth(n) } })
  return (
    <span
      className="relative flex h-full items-center"
      data-column={id}
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        e.preventDefault()
        const from = e.dataTransfer.getData("text/scorcio-column") as ColumnId
        if (settings.order.includes(from)) change(moveColumn(settings, from, id))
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
          start.current = { x: e.clientX, width }
        }}
        onPointerMove={e => {
          if (start.current) resize(start.current.width + e.clientX - start.current.x)
        }}
        onPointerUp={() => {
          start.current = null
        }}
        onPointerCancel={() => {
          start.current = null
        }}
        onLostPointerCapture={() => {
          start.current = null
        }}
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

export function ColumnCells({ cells, columns }: { cells: Record<ColumnId, ReactNode>; columns: ColumnId[] }) {
  return columns.map(id => (
    <div key={id} data-column={id}>
      {cells[id]}
    </div>
  ))
}
