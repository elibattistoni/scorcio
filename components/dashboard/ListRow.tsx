"use client"

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { formatDateTime, formatDay, formatMinutes, listDate } from "@/lib/data/format"
import { isOpen, isOverdue, openBlockers } from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { CopyLinkButton } from "./CopyLinkButton"
import { useReadyData } from "./DataProvider"
import { BlockedIcon, PriorityFlag, StatusPill, TypeIcon } from "./TaskBits"
import { TaskLink, useTaskHref } from "./TaskLink"
import styles from "./TaskList.module.css"

import { ColumnCells, ColumnHeading, ColumnsButton, Divider, useColumns, writeColumnWidths } from "./ListColumns"

/** Keep the sticky header outside the horizontal scroll area so the page still scrolls vertically. */
export function ListTable({ children }: { children: ReactNode }) {
  const { layout, settings, change } = useColumns()
  const root = useRef<HTMLDivElement>(null)
  const { compact, pinned, columns, widths, nameWidth } = layout
  const [picked, setPicked] = useState<(typeof columns)[number] | null>(null)
  const moving = picked && columns.includes(picked) ? picked : null
  useLayoutEffect(() => {
    writeColumnWidths(root.current, widths)
    root.current?.style.setProperty("--name-width", `${nameWidth}px`)
  }, [root, widths, nameWidth])
  const header = useRef<HTMLDivElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const viewport = rows.current
    const content = track.current
    if (!viewport || !content || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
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
    <div ref={root} className={styles.table} data-compact={compact} data-pinned={pinned}>
      <div
        className={styles.headings}
        onKeyDown={e => {
          if (e.key === "Escape" && moving) {
            e.stopPropagation()
            setPicked(null)
          }
        }}
      >
        <div
          ref={header}
          data-testid="list-header"
          className={styles.header}
          onFocus={event => {
            const target = event.target as HTMLElement
            if (!target.closest("[data-column]")) return
            // Focus can scroll an overflow:hidden header independently of the rows.
            // Wait for that browser scroll, then reveal the control in the shared viewport.
            requestAnimationFrame(() => {
              if (document.activeElement !== target || !header.current || !rows.current) return
              const viewport = rows.current
              viewport.scrollLeft = header.current.scrollLeft
              const left = header.current.getBoundingClientRect().left + (pinned ? nameWidth : 0)
              const right = header.current.getBoundingClientRect().right - 36
              const rect = target.getBoundingClientRect()
              if (rect.left < left) viewport.scrollLeft -= left - rect.left
              else if (rect.right > right) viewport.scrollLeft += rect.right - right
              header.current.scrollLeft = viewport.scrollLeft
            })
          }}
        >
          <div className={styles.task}>
            {settings.taskWidth === undefined ? (
              <span>Task</span>
            ) : (
              <button
                type="button"
                className="rounded hover:bg-hover pointer-coarse:min-h-11"
                aria-label="Use automatic Task width"
                title="Use automatic Task width"
                onClick={() => change({ ...settings, taskWidth: undefined })}
              >
                Task
              </button>
            )}
            <Divider width={nameWidth} />
          </div>
          <div className={styles.fields}>
            {columns.map((id, index) => (
              <ColumnHeading
                key={id}
                id={id}
                width={widths[index]}
                moving={moving}
                pick={setPicked}
                fit={() => {
                  const cells = root.current?.querySelectorAll<HTMLElement>(`[data-column="${id}"]`)
                  let width = 40
                  cells?.forEach(cell => {
                    const clone = cell.cloneNode(true) as HTMLElement
                    Object.assign(clone.style, {
                      position: "fixed",
                      visibility: "hidden",
                      // Fit needs the full badge and flag widths, without inline-size containment.
                      containerType: "normal",
                      width: "max-content",
                      maxWidth: "none",
                      whiteSpace: "nowrap",
                      left: "0",
                      top: "0",
                    })
                    clone.querySelectorAll(".sr-only, [role=separator]").forEach(node => node.remove())
                    // Keep the clone out of the last-child rule reserved for the copy action.
                    cell.before(clone)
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
        <ColumnsButton cancelMove={() => setPicked(null)} />
        {moving && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 border-b border-line bg-sidebar px-2 text-xs"
          >
            <span className="wrap-anywhere">Move {layout.catalog.get(moving)?.label} · Choose another heading</span>
            <button
              type="button"
              onClick={() => setPicked(null)}
              className="rounded px-2 py-2 hover:bg-hover pointer-coarse:min-h-11"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
      <div
        ref={rows}
        role="region"
        aria-label="Project tasks"
        tabIndex={0}
        className={styles.scroll}
        onFocus={event => {
          const link = event.target
          if (!link.matches("a:focus-visible")) return
          const cell = link.closest<HTMLElement>('[data-column="blockedBy"], [data-column="blocking"]')
          if (!cell || cell.scrollWidth <= cell.clientWidth) return
          // Let the browser pan the List first. The pinned Task margin can leave
          // a focused link outside its own, narrower scroll area.
          requestAnimationFrame(() => {
            if (document.activeElement !== link) return
            const bounds = cell.getBoundingClientRect()
            const rect = link.getBoundingClientRect()
            if (rect.left < bounds.left || rect.right > bounds.right) cell.scrollLeft += rect.left - bounds.left
            cell.scrollIntoView({ block: "nearest", inline: "nearest" })
          })
        }}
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
          {children}
        </div>
      </div>
    </div>
  )
}

/** A date can be read in full without hovering or opening the task. */
function ListDate({
  label,
  value,
  today,
  relative,
  className,
}: {
  label: string
  value: string | null
  today: string
  relative?: boolean
  className?: string
}) {
  const [expanded, setExpanded] = useState(false)
  if (!value) return <span />
  const full = formatDateTime(value)
  const short = relative ? listDate(value, today) : formatDay(value, Number(today.slice(0, 4)))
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
      <time dateTime={value}>{expanded ? full : short}</time>
    </button>
  )
}

function DependencyCount({
  count,
  partial,
  blocking = false,
}: {
  count: number
  partial: boolean
  blocking?: boolean
}) {
  if (!count && !partial) return null
  const label = blocking ? "Blocking" : "Blocked by"
  const noun = blocking ? "task" : "open task"
  const description = count
    ? `${label} ${partial ? "at least " : ""}${count} ${noun}${count === 1 ? "" : "s"}`
    : `${label} an unknown number of ${noun}s (incomplete list)`
  return (
    <span
      role="img"
      aria-label={description}
      title={description}
      className={blocking ? "bg-(--blocking-bg) text-(--blocking-fg)" : "bg-(--danger-bg) text-(--danger-fg)"}
    >
      <BlockedIcon />
      {count ? `${count}${partial ? "+" : ""}` : "?"}
    </span>
  )
}

function PullRequestLink({ url }: { url: string }) {
  if (!/^https?:\/\//i.test(url)) return null
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return null
  }
  if (target.username || target.password) return null
  const number = target.hostname === "github.com" && target.pathname.match(/^\/[^/]+\/[^/]+\/pull\/(\d+)(?:\/|$)/)?.[1]
  return (
    <a className="text-link hover:underline" href={target.href} title={target.href} target="_blank" rel="noreferrer">
      {number ? `PR #${number}` : target.host}
    </a>
  )
}

function RelatedTasks({ ids, byId, partial }: { ids: string[]; byId: Map<string, Task>; partial?: boolean }) {
  return (
    <>
      {ids.map((id, index) => {
        const related = byId.get(id)
        // Current project IDs, older numbered tasks and legacy T numbers.
        const code = related?.name.match(/^(?:[A-Z][A-Z0-9]*-|T)?\d+(?=\s*[·—–]|$)/i)?.[0]
        return (
          <Fragment key={id}>
            {index > 0 && ", "}
            {related ? (
              <TaskLink taskId={id} className="text-link hover:underline">
                <span aria-hidden title={related.name} className={code ? undefined : "max-w-[14ch] truncate"}>
                  {code ?? related.name}
                </span>
                <span className="sr-only"> {related.name}</span>
              </TaskLink>
            ) : (
              "Unavailable task"
            )}
          </Fragment>
        )
      })}
      {partial && " (incomplete)"}
    </>
  )
}

interface ListRowProps {
  task: Task
  byId: Map<string, Task>
  childTasks?: readonly Task[]
  dimmed?: boolean
  expanded?: boolean
  subtaskCount?: number
  onToggle?: () => void
}

export function ListRow({ task, byId, dimmed, expanded, subtaskCount = 0, onToggle, childTasks = [] }: ListRowProps) {
  const { today } = useReadyData()
  const {
    layout: { columns },
  } = useColumns()
  const taskHref = useTaskHref()
  const count = `${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"}`
  const overdue = isOverdue(task, today)
  const dueToday = isOpen(task) && task.due === today
  const blocked = openBlockers(task, byId).length
  const blocking = task.blocking.length
  const spent = task.timeSpentMin ? formatMinutes(task.timeSpentMin) : ""
  return (
    <div data-testid={`row-${task.id}`} className={`group ${styles.row}`}>
      <div className={styles.task}>
        <div className={styles.identity}>
          <div className={styles.branch}>
            {subtaskCount > 0 && expanded !== false && <span aria-hidden />}
            {expanded !== undefined && (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={expanded}
                aria-label={`${expanded ? "Collapse" : "Expand"} ${count} of ${task.name}`}
                className="relative grid size-7 place-items-center rounded text-muted hover:bg-hover pointer-coarse:h-11 pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 pointer-coarse:before:right-0 pointer-coarse:before:w-11"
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
          </div>
          <TaskLink
            taskId={task.id}
            className={`flex min-w-0 items-center gap-2 py-2 text-sm pointer-coarse:py-3 ${dimmed ? "text-muted" : ""}`}
          >
            <StatusPill compact status={task.status} />
            <span title={task.name}>{task.name}</span>
            {expanded === false && <span className="text-xs text-muted">({subtaskCount})</span>}
          </TaskLink>
        </div>
      </div>
      <div className={styles.fields}>
        <ColumnCells
          values={task.fieldValues}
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
                <DependencyCount count={blocked} partial={task.blockedByTruncated} />
                <DependencyCount count={blocking} partial={task.blockingTruncated} blocking />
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
              <span className={styles.priorityContent}>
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
            lastEdited: <ListDate relative label="Last edited" value={task.lastEdited} today={today} />,
            branch: task.branch,
            prLink: task.prLink && <PullRequestLink url={task.prLink} />,
            parent: task.parentId ? (byId.get(task.parentId)?.name ?? "Unavailable task") : null,
            subtasks: columns.includes("subtasks") ? childTasks.map(t => t.name).join(", ") : null,
            blockedBy: <RelatedTasks ids={task.blockedBy} byId={byId} partial={task.blockedByTruncated} />,
            blocking: <RelatedTasks ids={task.blocking} byId={byId} partial={task.blockingTruncated} />,
            estimate: task.estimateHours == null ? null : formatMinutes(Math.round(task.estimateHours * 60)),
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
