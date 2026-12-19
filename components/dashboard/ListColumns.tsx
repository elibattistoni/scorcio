"use client"

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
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
  node?.style.setProperty("--columns", [...widths.map(width => `${width}px`), "minmax(44px, 1fr)"].join(" "))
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
const actionClass =
  "rounded px-2 py-1 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-blue-500 enabled:cursor-pointer disabled:opacity-50 pointer-coarse:min-h-11"
export function ColumnsButton({ cancelMove }: { cancelMove: () => void }) {
  const { settings, change, layout, ...controller } = useColumns()
  const [open, setOpen] = useState(false)
  const [tooltip, setTooltip] = useState(false)
  useEffect(() => {
    if (!tooltip) return
    function dismissTip(event: KeyboardEvent) {
      if (event.key === "Escape") setTooltip(false)
    }
    document.addEventListener("keydown", dismissTip)
    return () => document.removeEventListener("keydown", dismissTip)
  }, [tooltip])
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    panel.current?.scrollIntoView?.({ block: "nearest" })
    function dismiss(event: Event) {
      const node = event.target as Node
      if (!panel.current?.contains(node) && !trigger.current?.contains(node)) setOpen(false)
    }
    document.addEventListener("pointerdown", dismiss)
    document.addEventListener("focusin", dismiss)
    return () => {
      document.removeEventListener("pointerdown", dismiss)
      document.removeEventListener("focusin", dismiss)
    }
  }, [open])
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
    setTooltip(false)
  }
  return (
    <div
      className="absolute top-0 right-0 z-10 flex items-center bg-page"
      onKeyDown={e => {
        if (e.key === "Escape" && open) {
          e.stopPropagation()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label="Columns"
        className="grid h-9 w-9 pointer-coarse:h-11 place-items-center rounded text-muted hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 aria-expanded:bg-selected"
        aria-expanded={open}
        onFocus={() => setTooltip(!open)}
        onBlur={() => setTooltip(false)}
        onMouseEnter={() => setTooltip(!open)}
        onMouseLeave={() => setTooltip(false)}
        onClick={() => {
          setTooltip(false)
          cancelMove()
          setOpen(!open)
        }}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
        >
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M6 3v10m4-10v10" />
        </svg>
      </button>
      {!open && tooltip && (
        <span
          role="tooltip"
          className="pointer-events-none absolute top-full right-0 mt-1 rounded bg-neutral-800 px-2 py-1 text-xs text-white shadow dark:bg-neutral-200 dark:text-neutral-900"
        >
          Columns
        </span>
      )}
      {open && (
        <div
          ref={panel}
          role="region"
          aria-label="List columns"
          className="absolute top-full right-0 mt-1 grid max-h-[min(70dvh,34rem)] w-[min(18rem,100cqw)] grid-rows-[auto_minmax(5rem,1fr)_auto] overflow-auto rounded-lg border border-line bg-page p-1.5 text-xs text-neutral-900 shadow-lg dark:text-neutral-100"
        >
          <div className="min-w-0 px-1 pt-1">
            <div className="mb-1 flex items-center justify-between pl-1 font-medium">
              Columns
              <button
                type="button"
                className="grid size-6 place-items-center rounded text-muted hover:bg-hover pointer-coarse:size-9"
                aria-label="Close columns"
                onClick={close}
              >
                <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" stroke="currentColor" strokeWidth="1.5">
                  <path d="m4 4 8 8m0-8-8 8" />
                </svg>
              </button>
            </div>
            <LayoutPicker
              layouts={controller.layouts}
              saveLayouts={controller.saveLayouts}
              settings={settings}
              apply={change}
            />
            {controller.storageFailed && (
              <p role="status">Settings work for this session because browser storage is unavailable.</p>
            )}
          </div>
          <div className="min-h-20 overflow-y-auto overscroll-contain py-1">
            {layout.order.map(id => (
              <label
                key={id}
                className="flex min-h-7 cursor-pointer items-center gap-2 rounded px-2 py-1 wrap-anywhere hover:bg-hover focus-within:bg-hover pointer-coarse:min-h-11"
              >
                <input
                  type="checkbox"
                  className="size-3.5 shrink-0 accent-neutral-700 dark:accent-neutral-300"
                  checked={settings.visible.includes(id)}
                  onChange={e =>
                    change({
                      ...settings,
                      visible: e.target.checked ? [...settings.visible, id] : settings.visible.filter(c => c !== id),
                    })
                  }
                />
                {layout.catalog.get(id)!.label}
              </label>
            ))}
          </div>
          <div className="grid gap-1 border-t border-line pt-1">
            <p className="px-2 py-1 text-muted">
              {controller.overridden
                ? "This project has its own layout."
                : "This project follows the default. Changes apply here only."}
            </p>
            {controller.overridden && (
              <>
                <button type="button" className={actionClass} onClick={controller.useGlobal}>
                  Follow the default
                  <span className="block text-muted">Replace this project’s settings with the shared default.</span>
                </button>
                <button type="button" className={actionClass} onClick={controller.saveGlobal}>
                  Set as default
                  <span className="block text-muted">
                    Use this layout here and in all projects without their own layout.
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function ColumnHeading({
  id,
  width,
  fit,
  moving,
  pick,
}: {
  id: ColumnId
  width: number
  fit: () => number
  moving: ColumnId | null
  pick: (id: ColumnId | null) => void
}) {
  const { layout, move } = useColumns()
  const label = layout.catalog.get(id)!.label
  const drag = useRef<{ pointer: number; x: number; y: number; target?: HTMLElement | null } | null>(null)
  const suppressClick = useRef(false)
  function stop() {
    drag.current?.target?.removeAttribute("data-destination")
    drag.current = null
  }
  function destination(e: ReactPointerEvent<HTMLButtonElement>) {
    const node = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-column]")
    return node && node.parentElement === e.currentTarget.parentElement?.parentElement ? node : null
  }
  return (
    <span className="relative flex h-full items-center data-destination:bg-selected" data-column={id}>
      <button
        type="button"
        onPointerDown={e => {
          if (e.button !== 0 || e.isPrimary === false) return
          suppressClick.current = false
          // Keep touch panning and the two-tap alternative independent of mouse capture.
          if (e.pointerType === "touch") return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY }
        }}
        onPointerMove={e => {
          const start = drag.current
          if (!start || start.pointer !== e.pointerId) return
          if (!suppressClick.current) {
            if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return
            suppressClick.current = true
            pick(null)
          }
          const target = destination(e)
          if (target === start.target) return
          start.target?.removeAttribute("data-destination")
          start.target = target
          target?.setAttribute("data-destination", "")
        }}
        onPointerUp={e => {
          if (!drag.current || drag.current.pointer !== e.pointerId) return
          const to = suppressClick.current ? (destination(e)?.dataset.column as ColumnId | undefined) : undefined
          stop()
          if (to && to !== id && layout.columns.includes(to)) move(id, to)
        }}
        onLostPointerCapture={stop}
        onPointerCancel={stop}
        aria-pressed={moving === id}
        aria-label={`Move ${label}`}
        title={`${label} · Drag to reorder, tap two headings or use Alt + Left or Right`}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
        onClick={e => {
          if (suppressClick.current && e.detail !== 0) return
          if (moving && moving !== id) move(moving, id)
          pick(moving ? null : id)
        }}
        onKeyDown={e => {
          if (e.key === "Escape" && drag.current) {
            suppressClick.current = true
            stop()
          }
          if (!e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return
          e.preventDefault()
          e.stopPropagation()
          pick(null)
          const target = layout.columns[layout.columns.indexOf(id) + (e.key === "ArrowLeft" ? -1 : 1)]
          if (target) move(id, target)
        }}
        className="h-full min-w-0 flex-1 cursor-grab select-none active:cursor-grabbing overflow-hidden rounded py-1 text-center text-ellipsis wrap-normal hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 aria-pressed:bg-selected"
      >
        {label}
      </button>
      <Divider id={id} width={width} fit={fit} />
    </span>
  )
}

/** Task and detail dividers share pointer capture, cancellation and keyboard behavior. */
export function Divider({ id, width, fit }: { id?: ColumnId; width: number; fit?: () => number }) {
  const { settings, change, layout } = useColumns()
  const start = useRef<{ x: number; width: number; value: number } | null>(null)
  const [capture, setCapture] = useState<{ target: HTMLElement; pointerId: number } | null>(null)
  const cancelDrag = useEffectEvent((target: HTMLElement) => {
    start.current = null
    setCapture(null)
    preview(target)
  })
  // Pointer capture doesn't move keyboard focus to the divider.
  useEffect(() => {
    if (!capture) return
    const { target, pointerId } = capture
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !start.current) return
      event.preventDefault()
      event.stopPropagation()
      cancelDrag(target)
      if (target.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId)
    }
    window.addEventListener("keydown", escape, true)
    return () => window.removeEventListener("keydown", escape, true)
  }, [capture])
  const label = id ? layout.catalog.get(id)!.label : "Task"
  const clamp = (n: number) => (id ? clampWidth(n) : Math.round(Math.max(140, Math.min(layout.maxName, n))))
  function resize(value?: number) {
    if (!id) return change({ ...settings, taskWidth: value })
    const widths = { ...settings.widths }
    if (value === undefined) delete widths[id]
    else widths[id] = value
    change({ ...settings, widths })
  }
  function preview(target: HTMLElement, value?: number) {
    const table = target.closest<HTMLDivElement>("[data-compact]")
    if (!table) return
    if (!id) {
      table.dataset.pinned = String(value !== undefined || layout.pinned)
      table.style.setProperty("--name-width", `${value ?? layout.nameWidth}px`)
    } else
      writeColumnWidths(
        table,
        layout.widths.map((w, index) => (layout.columns[index] === id ? (value ?? w) : w)),
      )
  }
  function finish(event: ReactPointerEvent<HTMLElement>) {
    const drag = start.current
    start.current = null
    if (!drag) return
    setCapture(null)
    preview(event.currentTarget)
    if (drag.value !== drag.width) resize(drag.value)
  }
  const activate = () => resize(fit ? clamp(fit()) : undefined)
  return (
    <span
      role="separator"
      aria-label={`Resize ${label}`}
      title={
        id
          ? "Drag or use arrow keys to resize. Double-click or Enter to fit. Home for default width."
          : "Drag or use arrow keys to resize. Double-click, Enter or Home for automatic width."
      }
      aria-orientation="vertical"
      aria-valuemin={id ? 40 : 140}
      aria-valuemax={id ? 640 : layout.maxName}
      aria-valuenow={width}
      tabIndex={0}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-hover focus-visible:bg-hover pointer-coarse:-right-2 pointer-coarse:w-4"
      onDoubleClick={activate}
      onPointerDown={e => {
        if (e.button !== 0 || e.isPrimary === false) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        setCapture({ target: e.currentTarget, pointerId: e.pointerId })
        start.current = { x: e.clientX, width, value: width }
      }}
      onPointerMove={e => {
        const drag = start.current
        if (!drag) return
        drag.value = clamp(drag.width + e.clientX - drag.x)
        preview(e.currentTarget, drag.value)
      }}
      onPointerUp={finish}
      onPointerCancel={e => {
        setCapture(null)
        start.current = null
        preview(e.currentTarget)
      }}
      onLostPointerCapture={finish}
      onKeyDown={e => {
        if (!["ArrowLeft", "ArrowRight", "Home", "Enter"].includes(e.key)) return
        e.preventDefault()
        if (e.key === "Home") resize()
        else if (e.key === "Enter") activate()
        else resize(clamp(width + (e.key === "ArrowLeft" ? -16 : 16)))
      }}
    />
  )
}

export function ColumnCells({ cells, values }: { cells: Record<BuiltinId, ReactNode>; values: Task["fieldValues"] }) {
  const { layout } = useColumns()
  return layout.columns.map(id => {
    const builtin = id in cells
    const value = builtin ? cells[id as BuiltinId] : values?.[id as TaskField["id"]]
    return (
      <div key={id} data-column={id} title={typeof value === "string" && value ? value : undefined}>
        {!builtin && <span className="sr-only">{layout.catalog.get(id)!.label} </span>}
        {value}
      </div>
    )
  })
}
