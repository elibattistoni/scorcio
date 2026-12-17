// Small pieces of a task row, shared by the list, the dashboard and the task window.

import type { ReactNode } from "react"
import { formatDateTime, formatDay, formatMinutes, relativeDay } from "@/lib/data/format"
import { isOpen, isOverdue } from "@/lib/data/tasks"
import type { ChecklistProgress as Progress, DocType, Priority, Release, Status, Task } from "@/lib/data/types"

/**
 * Colours of each status (CSS variables in app/globals.css, one value per theme). `dot` is the dot in
 * the pill and the legend square; `chart` the slice; `line` the lines that mark it (the chart's
 * selection ring, retired's empty legend square). Retired is an empty grey ring and a light grey
 * slice; its line uses the darker dot grey, so the ring stays visible (3:1) next to the pale slice.
 * Written out in full so Tailwind finds every class.
 */
export const STATUS_STYLE: Record<Status, { pill: string; dot: string; chart: string; line: string }> = {
  todo: {
    pill: "bg-(--st-todo-bg) text-(--st-todo-fg) ring-(--st-todo-line)",
    dot: "bg-(--st-todo-dot)",
    chart: "var(--st-todo-dot)",
    line: "var(--st-todo-dot)",
  },
  "in progress": {
    pill: "bg-(--st-progress-bg) text-(--st-progress-fg) ring-(--st-progress-line)",
    dot: "bg-(--st-progress-dot)",
    chart: "var(--st-progress-dot)",
    line: "var(--st-progress-dot)",
  },
  done: {
    pill: "bg-(--st-done-bg) text-(--st-done-fg) ring-(--st-done-line)",
    dot: "bg-(--st-done-dot)",
    chart: "var(--st-done-dot)",
    line: "var(--st-done-dot)",
  },
  merged: {
    pill: "bg-(--st-merged-bg) text-(--st-merged-fg) ring-(--st-merged-line)",
    dot: "bg-(--st-merged-dot)",
    chart: "var(--st-merged-dot)",
    line: "var(--st-merged-dot)",
  },
  released: {
    pill: "bg-(--st-released-bg) text-(--st-released-fg) ring-(--st-released-line)",
    dot: "bg-(--st-released-dot)",
    chart: "var(--st-released-dot)",
    line: "var(--st-released-dot)",
  },
  retired: {
    pill: "bg-(--st-retired-bg) text-(--st-retired-fg) ring-(--st-retired-line)",
    dot: "inset-ring-[1.5px] inset-ring-(--st-retired-dot)",
    chart: "var(--st-retired-chart)",
    line: "var(--st-retired-dot)",
  },
}

/**
 * In a project's List, chips lose their labels before the task names lose any room: under 110rem (the
 * list's width, @container/list in TaskList) every chip shrinks to its icon, all at once, with the text
 * in the tooltip and for screen readers. Nothing changes outside the List. The column widths and names
 * change at the same size: COLUMN and TaskListHeader in TaskRow.
 */
const LABEL = "@max-[110rem]/list:sr-only"

/** `shrinks`: in a list row the pill shrinks to its dot (see LABEL); a group's heading keeps its text. */
export function StatusPill({ status, shrinks = false }: { status: Status; shrinks?: boolean }) {
  return (
    <span
      title={shrinks ? `Status: ${status}` : undefined}
      className={`inline-flex min-h-5.5 shrink-0 items-center gap-1.5 rounded-full px-2.5 py-[3px] text-xs font-medium whitespace-nowrap ring-1 ring-inset ${STATUS_STYLE[status].pill}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${STATUS_STYLE[status].dot}`} />
      <span className={shrinks ? LABEL : undefined}>{status}</span>
    </span>
  )
}

const PRIORITY_COLOR: Record<Priority, string> = {
  urgent: "text-(--urgent)",
  high: "text-(--high)",
  normal: "text-(--normal)",
  low: "text-neutral-400 dark:text-neutral-500", // an icon, kept light: low matters least
}

export function PriorityFlag({ priority, showLabel = false }: { priority: Priority | null; showLabel?: boolean }) {
  if (!priority) return <span className="inline-block w-4" aria-label="No priority" />
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs ${PRIORITY_COLOR[priority]}`}
      title={`Priority: ${priority}`}
    >
      <FlagIcon className="size-4" />
      {showLabel ? (
        <span className="text-neutral-700 dark:text-neutral-300">{priority}</span>
      ) : (
        <span className="sr-only">Priority: {priority}</span>
      )}
    </span>
  )
}

function FlagIcon({ className }: { className: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={className} fill="currentColor">
      <path d="M3 1.75a.75.75 0 0 1 1.5 0V2h7.69a.75.75 0 0 1 .6 1.2L11 5.75l1.79 2.55a.75.75 0 0 1-.6 1.2H4.5v4.75a.75.75 0 0 1-1.5 0Z" />
    </svg>
  )
}

/**
 * A small chip: due date, checklist, Blocked, Blocking. 3px above and below, like the pills; the minimum
 * height keeps it as tall when only the icon shows.
 */
const CHIP = "inline-flex min-h-5.5 items-center gap-1 rounded-md px-[7px] py-[3px] text-xs"
/** The 1px outline of the checklist and due-date chips. */
const OUTLINED = "ring-1 ring-(--outline-line) ring-inset"
/**
 * Date chips are at least as wide as the widest day without a year ("31 May", 75 px also in bold), so
 * "4 Dec" and "10 Dec" are the same size. A day with a year ("30 Sep 2027") is wider.
 */
const DATE_WIDTH = "min-w-19"

/** The priority in the list's column: the coloured flag and its name, in a chip like the dates. */
export function PriorityChip({ priority }: { priority: Priority | null }) {
  if (!priority) return <span className="sr-only">No priority</span>
  return (
    <span className={`${CHIP} ${OUTLINED} whitespace-nowrap text-(--outline-fg)`} title={`Priority: ${priority}`}>
      <span className={`inline-flex ${PRIORITY_COLOR[priority]}`}>
        <FlagIcon className="size-3.5" />
      </span>
      <span className="sr-only">Priority: </span>
      <span className={LABEL}>{priority}</span>
    </span>
  )
}

export function DueDate({ task, today }: { task: Pick<Task, "due" | "status">; today: string }) {
  if (!task.due) return null
  const overdue = isOverdue(task, today)
  const year = Number(today.slice(0, 4))
  const dueToday = isOpen(task) && task.due === today
  return (
    <span
      className={`${CHIP} ${DATE_WIDTH} @max-[110rem]/list:min-w-0 whitespace-nowrap ${
        overdue
          ? "bg-(--danger-bg) font-medium text-(--danger-fg)"
          : dueToday
            ? `${OUTLINED} font-medium text-(--blocking-fg)`
            : `${OUTLINED} text-(--outline-fg)`
      }`}
      title={`Due ${formatDay(task.due, year)} (${relativeDay(task.due, today)})`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="3" width="12" height="11" rx="2" />
        <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
      </svg>
      {overdue && <span className="sr-only">Overdue:</span>}
      <span className={LABEL}>{formatDay(task.due, year)}</span>
    </span>
  )
}

/** The day the task was added, with a plus (the due date has a calendar); the tooltip has the time. */
export function CreatedAt({ task, today }: { task: Pick<Task, "created">; today: string }) {
  return (
    <DateChip label="Created at" value={task.created} today={today}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 5.25v5.5M5.25 8h5.5" strokeLinecap="round" />
    </DateChip>
  )
}

/** When work on the task started (Notion's Start), with a play sign; nothing before that. */
export function StartedAt({ task, today }: { task: Pick<Task, "start">; today: string }) {
  if (!task.start) return null
  return (
    <DateChip label="Started" value={task.start} today={today}>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.75 5.5v5l4-2.5Z" strokeLinejoin="round" />
    </DateChip>
  )
}

/** When the task was done (Notion's Completed), with a tick; nothing before that. */
export function DoneAt({ task, today }: { task: Pick<Task, "completed">; today: string }) {
  if (!task.completed) return null
  return (
    <DateChip label="Done" value={task.completed} today={today}>
      <circle cx="8" cy="8" r="6" />
      <path d="m5.5 8 1.75 1.75L10.5 6.5" strokeLinecap="round" strokeLinejoin="round" />
    </DateChip>
  )
}

/** A past day in the list's date columns: the day on the chip, the time in the tooltip. */
function DateChip({
  label,
  value,
  today,
  children,
}: {
  label: string
  /** Local date-time, or a date. */
  value: string
  today: string
  /** The icon's shapes, in a 16×16 box. */
  children: ReactNode
}) {
  return (
    <span
      className={`${CHIP} ${OUTLINED} ${DATE_WIDTH} @max-[110rem]/list:min-w-0 whitespace-nowrap text-(--outline-fg) tabular-nums`}
      title={`${label} ${formatDateTime(value)}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        {children}
      </svg>
      <span className="sr-only">{label} </span>
      <span className={LABEL}>{formatDay(value.slice(0, 10), Number(today.slice(0, 4)))}</span>
    </span>
  )
}

export function ChecklistProgress({ progress }: { progress: Progress | null }) {
  if (!progress) return null
  const complete = progress.done === progress.total
  return (
    <span
      className={`${CHIP} ${OUTLINED} tabular-nums ${complete ? "text-(--st-done-fg)" : "text-(--outline-fg)"}`}
      title={`Checklist: ${progress.done} of ${progress.total} done`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="2" width="12" height="12" rx="3" />
        <path d="m5 8 2 2 4-4" />
      </svg>
      <span className="sr-only">Checklist</span>
      {progress.done}/{progress.total}
    </span>
  )
}

/** Tracked time, e.g. "2 h 10 min" (Task.timeSpentMin); nothing when none is logged or it's unknown. */
export function TimeSpent({ task }: { task: Pick<Task, "timeSpentMin" | "timeSpentPartial"> }) {
  if (!task.timeSpentMin) return null
  const text = formatMinutes(task.timeSpentMin)
  return (
    <span
      className={`${CHIP} ${OUTLINED} tabular-nums text-(--outline-fg)`}
      title={`Time spent: ${text}${task.timeSpentPartial ? " (may be incomplete)" : ""}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M4.5 2h7M4.5 14h7M5.5 2v2.5L8 8l2.5-3.5V2M5.5 14v-2.5L8 8l2.5 3.5V14" strokeLinejoin="round" />
      </svg>
      <span className="sr-only">Time spent</span>
      <span className={LABEL}>
        {text}
        {task.timeSpentPartial && (
          <>
            <span aria-hidden>+</span>
            <span className="sr-only"> (may be incomplete)</span>
          </>
        )}
      </span>
    </span>
  )
}

function BlockedIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.75">
      <circle cx="8" cy="8" r="6" />
      <path d="m3.8 12.2 8.4-8.4" />
    </svg>
  )
}

/**
 * Red "Blocked" chip when a task it depends on is still open; grey "Blocked?" when none of the known
 * blockers is open but Notion returned only part of the list; amber "Blocking N" chip (N+ when partial).
 */
export function DependencyBadge({
  blockedByOpen,
  blockingCount,
  blockedByPartial = false,
  blockingPartial = false,
}: {
  blockedByOpen: number
  blockingCount: number
  blockedByPartial?: boolean
  blockingPartial?: boolean
}) {
  const blockingLabel = `${blockingCount}${blockingPartial ? "+" : ""}`
  return (
    <>
      {blockedByOpen === 0 && blockedByPartial && (
        <span
          className={`${CHIP} bg-(--tag-bg) font-medium text-(--tag-fg)`}
          title="Notion returned only part of the blockers: this task may still be blocked"
        >
          <BlockedIcon />
          <span className={LABEL}>Blocked?</span>
        </span>
      )}
      {blockedByOpen > 0 && (
        <span
          className={`${CHIP} bg-(--danger-bg) font-medium text-(--danger-fg)`}
          title={`Blocked by ${blockedByOpen} open task${blockedByOpen === 1 ? "" : "s"}`}
        >
          <BlockedIcon />
          <span className={LABEL}>Blocked</span>
        </span>
      )}
      {blockingCount > 0 && (
        <span
          className={`${CHIP} bg-(--blocking-bg) font-medium text-(--blocking-fg)`}
          title={`Blocking ${blockingLabel} task${blockingCount === 1 && !blockingPartial ? "" : "s"}`}
        >
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          >
            <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 14h10" />
          </svg>
          <span className={LABEL}>Blocking {blockingLabel}</span>
        </span>
      )}
    </>
  )
}

/**
 * The task's release (e.g. R0.1) with a thin border. In list rows it has a fixed width so the
 * columns line up, and an empty slot of the same width when the task has no release.
 */
export function ReleaseChip({ release, fixedWidth = true }: { release: Release | null; fixedWidth?: boolean }) {
  if (!release) return fixedWidth ? <span aria-hidden className="inline-block w-11" /> : null
  return (
    <span
      className={`inline-block rounded border border-(--outline-line) py-[3px] text-center text-[11px] text-(--outline-fg) tabular-nums ${fixedWidth ? "w-11" : "px-1.5"}`}
      title={`Release ${release}`}
    >
      <span className="sr-only">Release </span>
      {release}
    </span>
  )
}

export function TagChip({ tag }: { tag: string }) {
  return <span className="rounded bg-(--tag-bg) px-1.5 py-[3px] text-xs text-(--tag-fg)">#{tag}</span>
}

export function DocTypeChip({ type }: { type: DocType | null }) {
  if (!type) return null
  return (
    <span className="shrink-0 rounded-full border border-(--outline-line) px-2 py-[3px] text-[11px] text-(--outline-fg)">
      {type}
    </span>
  )
}

const TYPE_STYLE = {
  bug: {
    label: "Bug",
    color: "text-(--bug)",
    path: "M8 3a3 3 0 0 1 3 3v.5h1.25a.75.75 0 0 1 0 1.5H11v1h1.25a.75.75 0 0 1 0 1.5H11A3 3 0 0 1 5 10.5H3.75a.75.75 0 0 1 0-1.5H5V8H3.75a.75.75 0 0 1 0-1.5H5V6a3 3 0 0 1 3-3Z",
  },
  milestone: { label: "Milestone", color: "text-(--milestone)", path: "M8 1.5 14.5 8 8 14.5 1.5 8Z" },
}

/** A bug's or milestone's icon, next to the name; nothing for a plain task. */
export function TypeIcon({ type }: { type: Task["type"] }) {
  if (type === "task") return null
  const { label, color, path } = TYPE_STYLE[type]
  return (
    <span className={`text-xs ${color}`} title={label}>
      <svg aria-hidden viewBox="0 0 16 16" className="inline size-3.5" fill="currentColor">
        <path d={path} />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** The type in the list's column: a chip for bugs and milestones; nothing for a plain task, so they stand out. */
export function TypeChip({ type }: { type: Task["type"] }) {
  if (type === "task") return null
  const { color, path } = TYPE_STYLE[type]
  return (
    <span className={`${CHIP} ${OUTLINED} whitespace-nowrap text-(--outline-fg)`} title={`Type: ${type}`}>
      <svg aria-hidden viewBox="0 0 16 16" className={`size-3.5 ${color}`} fill="currentColor">
        <path d={path} />
      </svg>
      <span className="sr-only">Type: </span>
      <span className={LABEL}>{type}</span>
    </span>
  )
}
