"use client"

import { openBlockers } from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { useReadyData } from "./DataProvider"
import {
  ChecklistProgress,
  CreatedAt,
  DependencyBadge,
  DoneAt,
  DueDate,
  PriorityChip,
  PriorityFlag,
  ReleaseChip,
  StartedAt,
  StatusPill,
  TagChip,
  TimeSpent,
  TypeChip,
  TypeIcon,
} from "./TaskBits"
import { CopyLinkButton } from "./CopyLinkButton"
import { TaskLink, useTaskHref } from "./TaskLink"

/**
 * The columns of a project's List: each cell of a row and its name in TaskListHeader share a class, so
 * they line up. Sizes are the list's own width (@container/list in TaskList). A column is as narrow as
 * its icon (28 px; 62 px for Blocked and Blocking together) until the size where its chips get their
 * labels (LABEL in TaskBits: the two must change together). Wide fits the widest usual chips: "milestone", "Blocked"
 * + "Blocking 12", "12 h 49 min", a date with its year, plus 6 px, as the gap suits the icons.
 * Under 42rem chips sit side by side, without Created, Started and Done.
 */
const COLUMN = {
  type: "contents @2xl/list:flex @2xl/list:w-7 @min-[110rem]/list:w-25.5",
  dependencies: "contents @2xl/list:flex @2xl/list:w-15.5 @2xl/list:gap-1.5 @min-[110rem]/list:w-49.5",
  time: "contents @2xl/list:flex @2xl/list:w-7 @min-[110rem]/list:w-28.5",
  due: "flex @2xl/list:w-7 @min-[110rem]/list:w-28.5",
  date: "hidden w-7 @2xl/list:flex @min-[110rem]/list:w-28.5",
  priority: "flex @2xl/list:w-7 @min-[110rem]/list:w-19",
}
/** Around the cells, in the rows and the header. */
const CELLS = "flex shrink-0 items-center gap-1.5"

/**
 * The column names above the list, in view while it scrolls. Only while the chips have labels: a name is
 * wider than an icon, and would take the room from the task names. Hidden from screen readers: every
 * chip says what it is.
 */
export function TaskListHeader() {
  return (
    <div
      aria-hidden
      data-testid="list-header"
      className="sticky top-0 z-10 hidden items-center gap-1 border-b border-line bg-page py-2 text-xs font-medium whitespace-nowrap text-muted @min-[110rem]/list:flex"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3 pr-2">
        <span className="min-w-0 flex-1">Task</span>
        <span className={CELLS}>
          <span className={COLUMN.type}>Type</span>
          <span className={COLUMN.dependencies}>Dependencies</span>
          <span className={COLUMN.time}>Time spent</span>
          <span className={COLUMN.due}>Due</span>
          {["Created", "Started", "Done"].map(name => (
            <span key={name} className={COLUMN.date}>
              {name}
            </span>
          ))}
          <span className={COLUMN.priority}>Priority</span>
        </span>
      </div>
      {/* The rows' copy-link button. */}
      <span className="w-7 shrink-0" />
    </div>
  )
}

interface TaskRowProps {
  task: Task
  /** Dimmed when the row is shown only as the parent of matching subtasks. */
  dimmed?: boolean
  /** Row inside a .tree list: starts right after the connector line. */
  tree?: boolean
  /** Leave out the status pill when the context already says the status (e.g. a chart slice). */
  hideStatus?: boolean
  /** Subtask toggle: undefined when the task has no (visible) subtasks. */
  expanded?: boolean
  subtaskCount?: number
  onToggle?: () => void
  showProject?: boolean
  /**
   * Row of a project's List: its details are in columns (COLUMN), with the dates and without the
   * checklist, release and tags, which the task window shows.
   */
  columns?: boolean
}

export function TaskRow({
  task,
  dimmed = false,
  tree = false,
  hideStatus = false,
  expanded,
  subtaskCount = 0,
  onToggle,
  showProject = false,
  columns = false,
}: TaskRowProps) {
  const { workspace, today } = useReadyData()
  const byId = new Map(workspace.tasks.map(t => [t.id, t]))
  const project = showProject ? workspace.projects.find(p => p.id === task.projectId) : undefined
  const taskHref = useTaskHref()

  return (
    <div
      // A container: what the row shows depends on its own width (a narrow dashboard card or a wide
      // project page), not on the window's.
      className="group @container flex items-center gap-1 rounded-lg transition-colors hover:bg-hover"
      data-testid={`row-${task.id}`}
    >
      {expanded !== undefined && (
        <span className="flex w-5 shrink-0 justify-center">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"} of ${task.name}`}
            className="rounded p-0.5 text-muted outline-none hover:bg-hover hover:text-neutral-700 focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-neutral-200"
          >
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className={`size-3.5 transition-transform ${expanded ? "rotate-90" : ""}`}
              fill="currentColor"
            >
              <path d="M6 3.5 11 8l-5 4.5Z" />
            </svg>
          </button>
        </span>
      )}
      <TaskLink
        taskId={task.id}
        className={`flex min-w-0 flex-1 scroll-mt-10 items-center gap-3 rounded-lg py-2 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tree || expanded !== undefined ? "pl-1" : "pl-2"}`}
      >
        {!hideStatus && <StatusPill status={task.status} shrinks={columns} />}
        {/* overflow-hidden: whatever doesn't fit is cut off, never drawn over the next column. */}
        <span className={`min-w-0 flex-1 overflow-hidden ${dimmed ? "text-muted" : ""}`}>
          <span className="flex min-w-0 items-center gap-1.5">
            {!columns && <TypeIcon type={task.type} />}
            <span className="truncate text-sm" title={task.name}>
              {task.name}
            </span>
            {expanded === false && subtaskCount > 0 && (
              <span className="shrink-0 text-xs text-muted">
                {subtaskCount} subtask{subtaskCount === 1 ? "" : "s"}
              </span>
            )}
            {!columns &&
              task.tags.map(t => (
                <span key={t} className="hidden shrink-0 @3xl:inline">
                  <TagChip tag={t} />
                </span>
              ))}
            {project && (
              <span className="hidden max-w-40 shrink-0 truncate text-xs text-muted @3xl:inline">{project.name}</span>
            )}
          </span>
          {/* Narrow rows: the project on a second line, so the task name keeps the full width. */}
          {project && <span className="block truncate text-xs text-muted @3xl:hidden">{project.name}</span>}
        </span>
        {columns ? (
          <ListCells task={task} byId={byId} today={today} />
        ) : (
          <CardDetails task={task} byId={byId} today={today} />
        )}
      </TaskLink>
      {/* Next to the link, not inside it: shown on hover and keyboard focus; not in rows under 24rem (phones), where the
          row has no room (the task window has the button). */}
      <CopyLinkButton
        name={task.name}
        notionId={task.id}
        demoHref={taskHref(task.id)}
        className="hidden opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 @sm:inline-flex"
      />
    </div>
  )
}

interface DetailsProps {
  task: Task
  byId: Map<string, Task>
  today: string
}

function Dependencies({ task, byId }: Pick<DetailsProps, "task" | "byId">) {
  return (
    <DependencyBadge
      blockedByOpen={openBlockers(task, byId).length}
      blockingCount={task.blocking.length}
      blockedByPartial={task.blockedByTruncated}
      blockingPartial={task.blockingTruncated}
    />
  )
}

/** A List row's details, one cell per column. An empty cell keeps its width, so the others line up. */
function ListCells({ task, byId, today }: DetailsProps) {
  return (
    <span className={CELLS}>
      <span className={COLUMN.type}>
        <TypeChip type={task.type} />
      </span>
      <span className={COLUMN.dependencies}>
        <Dependencies task={task} byId={byId} />
      </span>
      <span className={COLUMN.time}>
        <TimeSpent task={task} />
      </span>
      <span className={COLUMN.due}>
        <DueDate task={task} today={today} />
      </span>
      <span className={COLUMN.date}>
        <CreatedAt task={task} today={today} />
      </span>
      <span className={COLUMN.date}>
        <StartedAt task={task} today={today} />
      </span>
      <span className={COLUMN.date}>
        <DoneAt task={task} today={today} />
      </span>
      <span className={COLUMN.priority}>
        <PriorityChip priority={task.priority} />
      </span>
    </span>
  )
}

/**
 * The details in a Dashboard card. Narrow rows: only due date and priority, so the task name keeps room;
 * from 36rem the dependencies, checklist, time spent and release too (and from 48rem the tags and
 * project, next to the name). The task window shows everything.
 */
function CardDetails({ task, byId, today }: DetailsProps) {
  return (
    <span className="flex shrink-0 items-center gap-3">
      <span className="hidden items-center gap-3 @xl:flex">
        <Dependencies task={task} byId={byId} />
        <ChecklistProgress progress={task.checklistProgress} />
        <TimeSpent task={task} />
        <ReleaseChip release={task.release} />
      </span>
      {/* Fixed width from 36rem, so the release column lines up whatever the due date: 108 px fits the
          widest label, an overdue date with its year ("30 Sep 2027", 104 px). */}
      <span className="flex justify-end @xl:w-27">
        <DueDate task={task} today={today} />
      </span>
      <PriorityFlag priority={task.priority} />
    </span>
  )
}
