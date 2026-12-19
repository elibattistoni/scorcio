import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import {
  DEFAULT_DIRECTION,
  hasActiveFilters,
  NO_FILTERS,
  type ListFilters,
  type SortBy,
  type SortDirection,
} from "@/lib/data/tasks"
import { PRIORITIES, RELEASES, STATUSES, TAGS, TASK_TYPES } from "@/lib/data/types"
import { ariaBinding, formatBinding, isMac, pageShortcutFor, shortcut } from "@/lib/shortcuts"

const FIELDS = { priority: "Priority", due: "Due date", created: "Created at" }
const FIRST: Record<SortBy, Record<SortDirection, string>> = {
  priority: { ascending: "Low priority first", descending: "Urgent first" },
  due: { ascending: "Earliest first", descending: "Latest first" },
  created: { ascending: "Oldest first", descending: "Newest first" },
}

const option =
  "flex min-h-7 cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-hover focus-within:bg-hover pointer-coarse:min-h-11"
const control = "size-3.5 shrink-0 accent-blue-600 pointer-coarse:size-4"

export function ListToolbar({
  filters,
  setFilters,
  sortBy,
  direction,
  setSortBy,
  setDirection,
}: {
  filters: ListFilters
  setFilters: (next: ListFilters) => void
  sortBy: SortBy
  direction: SortDirection
  setSortBy: (next: SortBy) => void
  setDirection: (next: SortDirection) => void
}) {
  const active = hasActiveFilters({ ...filters, query: "" })
  const group = useId()
  return (
    <div role="group" aria-label="Task search, filters and sorting" className="relative mb-3 flex items-center gap-1">
      <SearchBox value={filters.query} onChange={query => setFilters({ ...filters, query })} />
      <Popover
        label="Filters"
        active={active}
        description={active ? "Filters active" : "Filters"}
        icon={<path d="M1.5 3h13L9.5 9v4l-3 1V9z" fill={active ? "currentColor" : "none"} />}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <MultiSelect
            label="Status"
            options={STATUSES}
            selected={filters.statuses}
            onChange={statuses => setFilters({ ...filters, statuses })}
          />
          <MultiSelect
            label="Release"
            options={RELEASES}
            selected={filters.releases}
            onChange={releases => setFilters({ ...filters, releases })}
          />
          <MultiSelect
            label="Priority"
            options={PRIORITIES}
            selected={filters.priorities}
            onChange={priorities => setFilters({ ...filters, priorities })}
          />
          <MultiSelect
            label="Type"
            options={TASK_TYPES}
            selected={filters.types}
            onChange={types => setFilters({ ...filters, types })}
          />
          <MultiSelect
            label="Tags"
            options={TAGS}
            selected={filters.tags}
            onChange={tags => setFilters({ ...filters, tags })}
          />
        </div>
        <div className="mt-1 flex shrink-0 flex-wrap items-center justify-between border-t border-line pt-1">
          <label className={option}>
            <input
              type="checkbox"
              className={control}
              checked={filters.hideDone}
              onChange={e => setFilters({ ...filters, hideDone: e.target.checked })}
            />
            Hide done
          </label>
          <button
            type="button"
            className="rounded px-2 py-1 text-link hover:underline aria-disabled:text-muted aria-disabled:no-underline pointer-coarse:min-h-11"
            aria-disabled={!hasActiveFilters(filters)}
            onClick={() => {
              if (hasActiveFilters(filters)) setFilters(NO_FILTERS)
            }}
          >
            Clear filters
          </button>
        </div>
      </Popover>
      <Popover
        label="Sort"
        description={`Sort by ${FIELDS[sortBy]} · ${FIRST[sortBy][direction]}`}
        icon={
          <path
            d={
              direction === "ascending"
                ? "M2 4h6M2 8h4M2 12h2M12 14V2m-3 3 3-3 3 3"
                : "M2 4h6M2 8h4M2 12h2M12 2v12m-3-3 3 3 3-3"
            }
          />
        }
      >
        <div className="overflow-y-auto overscroll-contain">
          <fieldset>
            <legend className="sr-only">Sort by</legend>
            {(["priority", "due", "created"] as const).map(field => (
              <label className={option} key={field}>
                <input
                  type="radio"
                  className={control}
                  name={group + "-field"}
                  checked={sortBy === field}
                  onChange={() => {
                    setSortBy(field)
                    setDirection(DEFAULT_DIRECTION[field])
                  }}
                />
                {FIELDS[field]}
              </label>
            ))}
          </fieldset>
          <fieldset className="mt-1 border-t border-line pt-1">
            <legend className="sr-only">Direction</legend>
            {(["ascending", "descending"] as const).map(order => (
              <label className={option} key={order}>
                <input
                  type="radio"
                  className={control}
                  name={group + "-order"}
                  checked={direction === order}
                  onChange={() => setDirection(order)}
                />
                <span aria-hidden>{order === "ascending" ? "↑" : "↓"}</span>
                <span className="sr-only">{order}</span>
                {FIRST[sortBy][order]}
              </label>
            ))}
          </fieldset>
        </div>
      </Popover>
    </div>
  )
}

// Keep each panel next to its button in the tab order, anchored to the full toolbar on narrow Lists.
function Popover({
  label,
  description,
  active = false,
  icon,
  children,
}: {
  label: string
  description: string
  active?: boolean
  icon: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [tip, setTip] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open && !tip) return
    // Expanding a group can push the footer below a short viewport after opening.
    const element = panel.current
    const observer =
      element && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => element.scrollIntoView({ block: "nearest" }))
        : null
    if (element) {
      element.focus({ preventScroll: true })
      observer?.observe(element)
    }
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false)
        setTip(false)
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (open) {
        event.preventDefault()
        close()
      } else setTip(false)
    }
    document.addEventListener("pointerdown", dismiss)
    document.addEventListener("focusin", dismiss)
    document.addEventListener("keydown", escape)
    return () => {
      observer?.disconnect()
      document.removeEventListener("pointerdown", dismiss)
      document.removeEventListener("focusin", dismiss)
      document.removeEventListener("keydown", escape)
    }
  }, [open, tip])
  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
    setTip(false)
  }
  return (
    <div ref={root}>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-describedby={description === label ? undefined : id + "-tip"}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        className={`relative grid size-9 place-items-center rounded hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 aria-expanded:bg-selected pointer-coarse:size-11 ${active ? "text-link" : "text-muted"}`}
        onFocus={() => setTip(!open)}
        onBlur={() => setTip(false)}
        onMouseEnter={() => setTip(!open)}
        onMouseLeave={() => setTip(false)}
        onClick={() => {
          setTip(false)
          setOpen(!open)
        }}
      >
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="size-4"
          stroke="currentColor"
          strokeWidth="1.35"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {icon}
        </svg>
        <span
          hidden={!tip || open}
          id={id + "-tip"}
          role="tooltip"
          className="pointer-events-none absolute top-full right-0 z-10 mt-1 w-max max-w-[75cqw] rounded bg-neutral-800 px-2 py-1 text-xs text-white shadow dark:bg-neutral-200 dark:text-neutral-900"
        >
          {description}
        </span>
      </button>
      {open && (
        <div
          ref={panel}
          tabIndex={-1}
          role="region"
          aria-label={label}
          id={id}
          className="absolute top-full right-0 z-10 mt-1 scroll-mb-2 flex max-h-[min(70dvh,34rem)] w-[min(18rem,100%)] flex-col overflow-auto rounded-lg border border-line bg-page p-1.5 text-xs text-neutral-900 shadow-lg outline-none dark:text-neutral-100"
        >
          <div className="mb-1 flex shrink-0 items-center justify-between pr-1 pl-2 font-medium">
            {label}
            <button
              type="button"
              aria-label={`Close ${label.toLowerCase()}`}
              onClick={close}
              className="grid size-6 place-items-center rounded text-muted hover:bg-hover pointer-coarse:size-11"
            >
              <svg aria-hidden viewBox="0 0 16 16" className="size-4" stroke="currentColor" strokeWidth="1.5">
                <path d="m4 4 8 8m0-8-8 8" />
              </svg>
            </button>
          </div>
          {children}
        </div>
      )}
    </div>
  )
}

function MultiSelect<T extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: readonly T[]
  selected: T[]
  onChange: (next: T[]) => void
}) {
  return (
    <details className="group">
      <summary className={`${option} list-none [&::-webkit-details-marker]:hidden`}>
        {label}
        <span className="ml-auto truncate text-link">{selected.join(", ")}</span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="size-3 shrink-0 text-muted group-open:rotate-90"
          stroke="currentColor"
          strokeWidth="1.5"
          fill="none"
        >
          <path d="m6 3 5 5-5 5" />
        </svg>
      </summary>
      <fieldset className="pl-3">
        <legend className="sr-only">{label}</legend>
        {options.map(o => (
          <label key={o} className={option}>
            <input
              type="checkbox"
              className={control}
              checked={selected.includes(o)}
              onChange={e => onChange(e.target.checked ? [...selected, o] : selected.filter(s => s !== o))}
            />
            {o}
          </label>
        ))}
      </fieldset>
    </details>
  )
}

/** The search by task name, just above the list. Escape also clears it in browsers without native search dismissal. */
const SEARCH = shortcut("search-tasks").keys[0]
const noSubscription = () => () => {}

/**
 * ⌘F (Ctrl+F elsewhere) puts the cursor in the box and selects its text, but only while the box can be
 * used: not while a task or doc window makes the List behind it inert, where the key does what it
 * always does (the browser's find).
 */
function SearchBox({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const box = input.current
      if (e.defaultPrevented || !box || box.closest("[inert]") || pageShortcutFor(e) !== "search-tasks") return
      e.preventDefault()
      box.focus()
      box.select()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])
  // The platform is known only in the browser: the page built ahead of time says Ctrl until hydration.
  const mac = useSyncExternalStore(noSubscription, isMac, () => false)
  return (
    <div className="relative mr-1 min-w-0 flex-1">
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <circle cx="7" cy="7" r="4.5" />
        <path d="m10.5 10.5 3 3" />
      </svg>
      <input
        ref={input}
        type="search"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Escape" && value && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            onChange("")
          }
        }}
        placeholder="Search tasks"
        aria-label="Search tasks by name"
        aria-keyshortcuts={ariaBinding(SEARCH, mac)}
        spellCheck={false}
        autoComplete="off"
        className="peer w-full min-w-0 pointer-coarse:h-11 rounded-md border border-line bg-card py-1.5 pr-2.5 pl-8 text-sm outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-blue-500"
      />
      {/* The hint, while the box is empty and not in use; the screen reader has aria-keyshortcuts. */}
      {value === "" && (
        <kbd
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-line px-1.5 font-sans text-xs text-muted peer-focus:hidden @max-sm/list:hidden"
        >
          {formatBinding(SEARCH, mac)}
        </kbd>
      )}
    </div>
  )
}
