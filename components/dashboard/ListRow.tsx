"use client"

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { formatDateTime, formatMinutes, listDate } from "@/lib/data/format"
import { isOpen, isOverdue, openBlockers } from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { CopyLinkButton } from "./CopyLinkButton"
import { useReadyData } from "./DataProvider"
import { DependencyBadge, PriorityFlag, STATUS_STYLE, TypeIcon } from "./TaskBits"
import { TaskLink, useTaskHref } from "./TaskLink"
import styles from "./TaskList.module.css"

import { COLUMNS, DEFAULT_COLUMNS, type ColumnId } from "@/lib/data/list-columns"
import { ColumnCells, ColumnHeading, useColumns } from "./ListColumns"

function useVisibleColumns(compact: boolean) {
  const { settings } = useColumns()
  const order = settings.order.filter(id => settings.visible.includes(id))
  // Preserve the established mobile default; an explicit reorder takes precedence.
  if (compact && settings.order.join() === DEFAULT_COLUMNS.order.join() && order.includes("due")) {
    return ["due" as ColumnId, ...order.filter(id => id !== "due")]
  }
  return order
}

/** Keep the sticky header outside the horizontal scroll area so the page still scrolls vertically. */
export function ListTable({ children }: { children: ReactNode }) {
  const { settings } = useColumns()
  const root = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(1024)
  const narrowWidths: Partial<Record<ColumnId, number>> = {
    type: 40,
    dependencies: 92,
    spent: 60,
    due: 64,
    created: 64,
    start: 64,
    completed: 64,
    priority: 52,
  }
  const desktopWidth = (id: ColumnId) =>
    settings.widths[id] ?? (available < 800 ? narrowWidths[id] : undefined) ?? COLUMNS.find(c => c.id === id)!.width
  const desktopTotal = settings.visible.reduce((sum, id) => sum + desktopWidth(id), 44)
  const compact = available < Math.max(704, desktopTotal + 144)
  const columns = useVisibleColumns(compact)
  const widths = columns.map(id => settings.widths[id] ?? (compact ? 120 : desktopWidth(id)))
  const total = widths.reduce((a, b) => a + b, 44)
  const template = [...widths.map(w => `${w}px`), "44px"].join(" ")
  const nameWidth = Math.max(140, available - Math.min(total, available < 432 ? 120 : available < 560 ? 240 : 360))
  useLayoutEffect(() => {
    root.current?.style.setProperty("--columns", template)
    root.current?.style.setProperty("--fields-width", `${total}px`)
    root.current?.style.setProperty("--name-width", `${nameWidth}px`)
  }, [template, total, nameWidth])
  useEffect(() => {
    if (!root.current || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(entries => setAvailable(entries[0].contentRect.width))
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  const header = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const viewport = rows.current
    const content = track.current
    if (!viewport || !content || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      setOverflow(viewport.scrollWidth > viewport.clientWidth)
      if (header.current) header.current.scrollLeft = viewport.scrollLeft
    })
    observer.observe(viewport)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  function pan(direction: number) {
    const viewport = rows.current
    const name = header.current?.firstElementChild
    if (!viewport || !name) return
    // On small screens the fields move, on desktop the names move.
    const step =
      getComputedStyle(name).position === "sticky" ? viewport.clientWidth - name.clientWidth : name.clientWidth - 24
    viewport.scrollLeft += direction * step
  }

  return (
    <div ref={root} className={styles.table} data-compact={compact}>
      <div ref={header} data-testid="list-header" className={styles.header}>
        <div className={styles.task}>
          <span>Task</span>
          {overflow && (
            <span className="ml-auto flex text-muted">
              {[-1, 1].map(direction => (
                <button
                  key={direction}
                  type="button"
                  aria-label={direction < 0 ? "Scroll list left" : "Scroll list right"}
                  onClick={() => pan(direction)}
                  className="grid size-7 place-items-center rounded hover:bg-hover pointer-coarse:size-11"
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    className={`size-4 ${direction < 0 ? "rotate-180" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  >
                    <path d="m6 3 5 5-5 5" />
                  </svg>
                </button>
              ))}
            </span>
          )}
        </div>
        <div className={styles.fields}>
          {columns.map((id, index) => (
            <ColumnHeading
              key={id}
              id={id}
              width={widths[index]}
              fit={() => {
                const cells = root.current?.querySelectorAll<HTMLElement>(`[data-column="${id}"]`)
                let width = 40
                cells?.forEach(cell => {
                  const clone = cell.cloneNode(true) as HTMLElement
                  Object.assign(clone.style, {
                    position: "fixed",
                    visibility: "hidden",
                    width: "max-content",
                    maxWidth: "none",
                    whiteSpace: "nowrap",
                    left: "0",
                    top: "0",
                  })
                  clone.querySelectorAll(".sr-only, [role=separator]").forEach(node => node.remove())
                  document.body.append(clone)
                  width = Math.max(width, clone.getBoundingClientRect().width + 24)
                  clone.remove()
                })
                return width
              }}
            />
          ))}
          <span />
        </div>
      </div>
      <div
        ref={rows}
        role="region"
        aria-label="Project tasks"
        tabIndex={0}
        className={styles.scroll}
        onKeyDown={event => {
          if (event.target !== event.currentTarget || event.altKey || event.metaKey || event.ctrlKey) return
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          pan(event.key === "ArrowLeft" ? -1 : 1)
        }}
        onScroll={event => {
          if (header.current) header.current.scrollLeft = event.currentTarget.scrollLeft
        }}
      >
        <div ref={track} className={styles.track}>
          <CompactContext.Provider value={compact}>{children}</CompactContext.Provider>
        </div>
      </div>
    </div>
  )
}

const CompactContext = createContext(false)

/** A date can be read in full without hovering or opening the task. */
function ListDate({
  label,
  value,
  today,
  past,
  className,
}: {
  label: string
  value: string | null
  today: string
  past?: "weekday" | "date"
  className?: string
}) {
  const [expanded, setExpanded] = useState(false)
  if (!value) return <span />
  const full = formatDateTime(value)
  return (
    <button
      type="button"
      className={className}
      title={`${label} ${full}`}
      aria-label={`${label} ${full}`}
      aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}
    >
      <span className="sr-only">{label} </span>
      <time dateTime={value}>{expanded ? full : listDate(value, today, past)}</time>
    </button>
  )
}

interface ListRowProps {
  task: Task
  byId: Map<string, Task>
  nested?: boolean
  dimmed?: boolean
  expanded?: boolean
  subtaskCount?: number
  onToggle?: () => void
}

export function ListRow({ task, byId, nested, dimmed, expanded, subtaskCount = 0, onToggle }: ListRowProps) {
  const { today } = useReadyData()
  const columns = useVisibleColumns(useContext(CompactContext))
  const taskHref = useTaskHref()
  const count = `${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"}`
  const overdue = isOverdue(task, today)
  const dueToday = isOpen(task) && task.due === today
  const blocked = openBlockers(task, byId).length
  const blocking = task.blocking.length
  const relationNames = (ids: string[]) => ids.map(id => byId.get(id)?.name ?? "Unavailable task").join(", ")
  const spent = task.timeSpentMin ? formatMinutes(task.timeSpentMin) : ""
  return (
    <div data-testid={`row-${task.id}`} className={`group ${styles.row}`}>
      <div className={styles.task}>
        <div className={styles.identity}>
          {nested && <span aria-hidden className={styles.indent} />}
          {expanded !== undefined && (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${count} of ${task.name}`}
              className="grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-hover pointer-coarse:size-11"
            >
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                className={`size-3.5 ${expanded ? "rotate-90" : ""}`}
                fill="currentColor"
              >
                <path d="M6.5 3.5 11 8l-4.5 4.5Z" />
              </svg>
            </button>
          )}
          <TaskLink
            taskId={task.id}
            className={`flex min-w-0 items-center gap-2 py-2 text-sm pointer-coarse:min-h-11 ${dimmed ? "text-muted" : ""}`}
          >
            <span
              title={`Status: ${task.status}`}
              className={`size-2.5 shrink-0 rounded-full ${STATUS_STYLE[task.status].dot}`}
            >
              <span className="sr-only">{task.status}</span>
            </span>
            <span className="min-w-0">{task.name}</span>
            {expanded === false && <span className="text-xs text-muted">({subtaskCount})</span>}
          </TaskLink>
        </div>
      </div>
      <div className={styles.fields}>
        <ColumnCells
          columns={columns}
          cells={{
            type: (
              <span title={task.type === "task" ? undefined : `Type: ${task.type}`}>
                {task.type !== "task" && (
                  <>
                    <span className="sr-only">Type: {task.type}</span>
                    <span aria-hidden>
                      <TypeIcon type={task.type} /> <span className={styles.type}>{task.type}</span>
                    </span>
                  </>
                )}
              </span>
            ),
            dependencies: (
              <span className={styles.dependencies}>
                <DependencyBadge
                  blockedByOpen={blocked}
                  blockingCount={blocking}
                  blockedByPartial={task.blockedByTruncated}
                  blockingPartial={task.blockingTruncated}
                />
              </span>
            ),
            spent: (
              <span>
                {spent && (
                  <>
                    <span className="sr-only">Time spent </span>
                    {spent}
                    {task.timeSpentPartial && (
                      <>
                        +<span className="sr-only"> (may be incomplete)</span>
                      </>
                    )}
                  </>
                )}
              </span>
            ),
            due: (
              <ListDate
                label={overdue ? "Overdue" : "Due"}
                value={task.due}
                past="date"
                today={today}
                className={
                  overdue ? "font-medium text-(--danger-fg)" : dueToday ? "font-medium text-(--blocking-fg)" : undefined
                }
              />
            ),
            created: <ListDate label="Created at" value={task.created} today={today} />,
            start: <ListDate label="Started" value={task.start} today={today} />,
            completed: <ListDate label="Done" value={task.completed} today={today} />,
            priority: (
              <span>
                {task.priority ? (
                  <>
                    <PriorityFlag priority={task.priority} />
                    <span aria-hidden className={styles.priority}>
                      {task.priority}
                    </span>
                  </>
                ) : (
                  <span className="sr-only">No priority</span>
                )}
              </span>
            ),

            release: task.release,
            tags: task.tags.join(", "),
            lastEdited: <ListDate label="Last edited" value={task.lastEdited} today={today} />,
            branch: task.branch,
            prLink:
              task.prLink &&
              (/^https?:\/\//i.test(task.prLink) ? (
                <a href={task.prLink} target="_blank" rel="noreferrer">
                  {task.prLink}
                </a>
              ) : (
                task.prLink
              )),
            parent: task.parentId ? relationNames([task.parentId]) : null,
            subtasks: relationNames(
              Array.from(byId.values())
                .filter(t => t.parentId === task.id)
                .map(t => t.id),
            ),
            blockedBy: (
              <>
                {relationNames(task.blockedBy)}
                {task.blockedByTruncated ? " (incomplete)" : ""}
              </>
            ),
            blocking: (
              <>
                {relationNames(task.blocking)}
                {task.blockingTruncated ? " (incomplete)" : ""}
              </>
            ),
            estimate: task.estimateHours ?? null,
          }}
        />
        <CopyLinkButton
          name={task.name}
          notionId={task.id}
          demoHref={taskHref(task.id)}
          className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100"
        />
      </div>
    </div>
  )
}
