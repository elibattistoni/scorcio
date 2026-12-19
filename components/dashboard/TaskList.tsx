"use client"

// The project's List tab: tasks grouped by status, subtasks nested and collapsible,
// sort by priority, due date or creation date (either way round), filters (status, release, priority,
// type, tags), "hide done" and a search by task name.

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react"
import {
  buildListGroups,
  DEFAULT_DIRECTION,
  hasActiveFilters,
  NO_FILTERS,
  type ListFilters,
  type SortBy,
  type SortDirection,
} from "@/lib/data/tasks"
import { PRIORITIES, RELEASES, STATUSES, TAGS, TASK_TYPES, type Task } from "@/lib/data/types"
import { ariaBinding, formatBinding, isMac, pageShortcutFor, shortcut } from "@/lib/shortcuts"
import { useData } from "./DataProvider"
import { EmptyState, SkeletonRows } from "./Skeleton"
import { Select } from "./Select"
import { StatusPill } from "./TaskBits"
import { ListRow, ListTable } from "./ListRow"
import { ColumnsButton, ListColumnsProvider, useListColumns } from "./ListColumns"
import styles from "./TaskList.module.css"
import { useViewOption } from "./ViewOptions"

/** What comes first in each sort and direction, for the direction button's name. */
const FIRST: Record<SortBy, Record<SortDirection, string>> = {
  priority: { ascending: "low priority first", descending: "urgent first" },
  due: { ascending: "earliest first", descending: "latest first" },
  created: { ascending: "oldest first", descending: "newest first" },
}

export function TaskList({ projectId }: { projectId: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { workspace, status } = useData()
  const columns = useListColumns(projectId, containerRef, workspace.taskFields)
  // Kept per project while the app is open, so they survive a switch to the Graph or Docs tab.
  const [filters, setFilters] = useViewOption<ListFilters>(`list:${projectId}:filters`, NO_FILTERS)
  const [sortBy, setSortBy] = useViewOption<SortBy>(`list:${projectId}:sort`, "priority")
  const [direction, setDirection] = useViewOption<SortDirection>(
    `list:${projectId}:direction`,
    DEFAULT_DIRECTION.priority,
  )
  const [collapsed, setCollapsed] = useViewOption<ReadonlySet<string>>(`list:${projectId}:collapsed`, new Set())

  const { byId, childrenByParent } = useMemo(() => {
    const byId = new Map(workspace.tasks.map(t => [t.id, t]))
    const childrenByParent = new Map<string, Task[]>()
    for (const task of workspace.tasks) {
      if (!task.parentId) continue
      const siblings = childrenByParent.get(task.parentId) ?? []
      siblings.push(task)
      childrenByParent.set(task.parentId, siblings)
    }
    return { byId, childrenByParent }
  }, [workspace.tasks])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const projectTasks = workspace.tasks.filter(t => t.projectId === projectId)
  const groups = buildListGroups(projectTasks, filters, sortBy, direction)
  const searching = filters.query.trim() !== ""
  const shown = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + 1 + r.children.length, 0), 0)

  const toggle = (id: string) => {
    const next = new Set(collapsed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setCollapsed(next)
  }

  return (
    <ListColumnsProvider value={columns}>
      <div ref={containerRef} className="@container/list">
        <div
          className="relative flex flex-wrap items-center gap-2 pb-3"
          role="toolbar"
          aria-label="Filters and sorting"
        >
          <button
            type="button"
            className="rounded-md border border-line bg-card px-2.5 py-2 text-sm @3xl/list:hidden"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            Filters{hasActiveFilters({ ...filters, query: "" }) ? " •" : ""}
          </button>
          <div
            className={`${styles.filters} ${filtersOpen ? "flex" : "hidden"} flex-wrap items-center gap-2 @3xl/list:flex`}
          >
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
            <label className="ml-1 flex items-center gap-1.5 text-sm text-neutral-700 dark:text-neutral-300">
              <input
                type="checkbox"
                checked={filters.hideDone}
                onChange={e => setFilters({ ...filters, hideDone: e.target.checked })}
                className="size-4 accent-blue-600"
              />
              Hide done
            </label>
            {hasActiveFilters(filters) && (
              <button
                type="button"
                onClick={() => setFilters(NO_FILTERS)}
                className="text-sm text-link hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
              Sort by
              <Select
                value={sortBy}
                onChange={e => {
                  const next = e.target.value as SortBy
                  setSortBy(next)
                  setDirection(DEFAULT_DIRECTION[next])
                }}
              >
                <option value="priority">Priority</option>
                <option value="due">Due date</option>
                <option value="created">Created at</option>
              </Select>
            </label>
            <ColumnsButton key={projectId} />
            <DirectionButton sortBy={sortBy} direction={direction} onChange={setDirection} />
          </div>
        </div>
        <SearchBox value={filters.query} onChange={query => setFilters({ ...filters, query })} />
        {/* Outside the branches below, so screen readers hear the count change while typing in the
          search box, down to no match at all. */}
        {status === "ready" && projectTasks.length > 0 && (
          <p className="sr-only" role="status">
            {shown === 0 ? "No tasks match" : `${shown} tasks shown`}
          </p>
        )}

        {status === "error" ? null : status === "loading" ? (
          <SkeletonRows />
        ) : projectTasks.length === 0 ? (
          <EmptyState title="No tasks in this project yet">
            Tasks added in Notion show up here when you come back to this window, or press ⌘R.
          </EmptyState>
        ) : groups.length === 0 ? (
          <EmptyState title={searching ? `No tasks match “${filters.query.trim()}”` : "No tasks match these filters"}>
            <button type="button" onClick={() => setFilters(NO_FILTERS)} className="text-link hover:underline">
              Clear filters
            </button>
          </EmptyState>
        ) : (
          <ListTable>
            {groups.map(g => (
              <section key={g.status} aria-labelledby={`group-${g.status.replace(" ", "-")}`}>
                <h2 id={`group-${g.status.replace(" ", "-")}`} className="flex items-center gap-2">
                  <StatusPill status={g.status} />
                  <span className="text-xs text-muted tabular-nums">{g.rows.length}</span>
                </h2>
                <ul>
                  {g.rows.map(row => {
                    // While searching, every parent is open (its matching subtasks are what was searched
                    // for) and has no collapse button, which would do nothing visible there.
                    const isCollapsed = !searching && collapsed.has(row.task.id)
                    const hasChildren = row.children.length > 0
                    return (
                      <li key={row.task.id}>
                        <ListRow
                          task={row.task}
                          dimmed={!row.matches}
                          expanded={hasChildren && !searching ? !isCollapsed : undefined}
                          subtaskCount={row.children.length}
                          onToggle={() => toggle(row.task.id)}
                          byId={byId}
                          childTasks={childrenByParent.get(row.task.id)}
                        />
                        {hasChildren && !isCollapsed && (
                          <ul aria-label={`Subtasks of ${row.task.name}`}>
                            {row.children.map(c => (
                              <li key={c.id}>
                                <ListRow task={c} byId={byId} childTasks={childrenByParent.get(c.id)} nested />
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </ListTable>
        )}
      </div>
    </ListColumnsProvider>
  )
}

/** The search by task name, just above the list. Esc empties it (the browser's own for type=search). */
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
    <div className="relative mb-4">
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
        placeholder="Search tasks by name"
        aria-label="Search tasks by name"
        aria-keyshortcuts={ariaBinding(SEARCH, mac)}
        spellCheck={false}
        autoComplete="off"
        className="peer w-full rounded-md border border-line bg-card py-1.5 pr-2.5 pl-8 text-sm outline-none placeholder:text-muted focus-visible:ring-2 focus-visible:ring-blue-500"
      />
      {/* The hint, while the box is empty and not in use; the screen reader has aria-keyshortcuts. */}
      {value === "" && (
        <kbd
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-line px-1.5 font-sans text-xs text-muted peer-focus:hidden"
        >
          {formatBinding(SEARCH, mac)}
        </kbd>
      )}
    </div>
  )
}

/** Turns the sort around. The arrow points up for ascending, down for descending. */
function DirectionButton({
  sortBy,
  direction,
  onChange,
}: {
  sortBy: SortBy
  direction: SortDirection
  onChange: (next: SortDirection) => void
}) {
  const other = direction === "ascending" ? "descending" : "ascending"
  return (
    <button
      type="button"
      onClick={() => onChange(other)}
      aria-label={`Sort order: ${direction}, ${FIRST[sortBy][direction]}`}
      title={`Sorted ${direction}: ${FIRST[sortBy][direction]}. Click for ${other}.`}
      className="rounded-md p-1.5 text-muted outline-none hover:bg-hover hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-neutral-50"
    >
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={direction === "ascending" ? "M8 13V3M4 7l4-4 4 4" : "M8 3v10M4 9l4 4 4-4"} />
      </svg>
    </button>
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
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [open])

  const active = selected.length > 0
  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={e => {
        if (e.key === "Escape" && open) {
          e.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(o => !o)}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          active
            ? "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-200"
            : "border-line bg-card text-neutral-700 hover:bg-hover dark:text-neutral-300"
        }`}
      >
        {label}
        {active && (
          <span className="rounded-full bg-blue-600 px-1.5 text-[11px] leading-4 text-white">{selected.length}</span>
        )}
        <svg aria-hidden viewBox="0 0 16 16" className="size-3" fill="currentColor">
          <path d="M4 6h8l-4 4.5Z" />
        </svg>
      </button>
      {open && (
        <fieldset
          id={panelId}
          className="absolute left-0 z-20 mt-1 min-w-40 rounded-lg border border-line bg-card p-1.5 shadow-lg"
        >
          <legend className="sr-only">{label}</legend>
          {options.map(o => (
            <label key={o} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
              <input
                type="checkbox"
                checked={selected.includes(o)}
                onChange={e => onChange(e.target.checked ? [...selected, o] : selected.filter(s => s !== o))}
                className="size-4 accent-blue-600"
              />
              {o}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}
