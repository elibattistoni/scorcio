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
  PriorityFlag,
  ReleaseChip,
  StartedAt,
  StatusPill,
  TagChip,
  TimeSpent,
  TypeIcon,
} from "./TaskBits"
import { CopyLinkButton } from "./CopyLinkButton"
import { TaskLink, useTaskHref } from "./TaskLink"

/**
 * The list's columns: each cell of a row and its label in TaskListHeader share a class, so they line
 * up. The /list sizes are the list's own width (@container/list in TaskList), so they do nothing in the
 * dashboard cards. Under 96rem the first three are `contents`: their chips sit side by side, as wide
 * as needed, and leave the room to the task name; from 96rem each has its own column. Widths fit the
 * widest usual chips: "Blocked" + "Blocking 12", "12/15", "12 h 49 min", and a date with its year.
 * Columns appear only when the task name keeps its room too: Created from 56rem, checklist and time
 * from 72rem, Started and Done from 88rem.
 */
const COLUMN = {
  dependencies: "contents @min-[96rem]/list:flex @min-[96rem]/list:w-48 @min-[96rem]/list:gap-1.5",
  checklist: "contents @max-6xl/list:hidden @min-[96rem]/list:flex @min-[96rem]/list:w-18",
  time: "contents @max-6xl/list:hidden @min-[96rem]/list:flex @min-[96rem]/list:w-27",
  release: "flex @2xl/list:w-12",
  due: "flex justify-end @xl:w-27 @2xl/list:justify-start",
  created: "hidden w-27 @4xl/list:flex",
  started: "hidden w-27 @min-[88rem]/list:flex",
  done: "hidden w-27 @min-[88rem]/list:flex",
  priority: "flex @2xl/list:w-12",
}

/**
 * The column names above the list, in view while it scrolls. Hidden in lists under 42rem, where rows
 * drop most columns, and from screen readers: every chip already says what it is.
 */
export function TaskListHeader() {
  return (
    <div
      aria-hidden
      data-testid="list-header"
      className="sticky top-0 z-10 hidden items-center gap-1 border-b border-line bg-page py-2 text-xs font-medium text-muted @2xl/list:flex"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3 pr-2">
        <span className="min-w-0 flex-1">Task</span>
        <span className="hidden @min-[96rem]/list:contents">
          <span className={COLUMN.dependencies}>Dependencies</span>
          <span className={COLUMN.checklist}>Checklist</span>
          <span className={COLUMN.time}>Time spent</span>
        </span>
        <span className={COLUMN.release}>Release</span>
        {/* No COLUMN.due: its 36rem width is the row's, and this isn't in a row. */}
        <span className="w-27">Due</span>
        <span className={COLUMN.created}>Created</span>
        <span className={COLUMN.started}>Started</span>
        <span className={COLUMN.done}>Done</span>
        <span className={COLUMN.priority}>Priority</span>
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
   * The list's date columns, by the list's width (a @container/list): see COLUMN.
   */
  showDates?: boolean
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
  showDates = false,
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
        {!hideStatus && <StatusPill status={task.status} />}
        {/* overflow-hidden: whatever doesn't fit is cut off, never drawn over the next column. */}
        <span className={`min-w-0 flex-1 overflow-hidden ${dimmed ? "text-muted" : ""}`}>
          <span className="flex min-w-0 items-center gap-1.5">
            <TypeIcon type={task.type} />
            <span className="truncate text-sm" title={task.name}>
              {task.name}
            </span>
            {expanded === false && subtaskCount > 0 && (
              <span className="shrink-0 text-xs text-muted">
                {subtaskCount} subtask{subtaskCount === 1 ? "" : "s"}
              </span>
            )}
            {task.tags.map(t => (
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
        <span className="flex shrink-0 items-center gap-3">
          {/* Narrow rows (phones, dashboard cards): only due date and priority, so the task name keeps
              room; from 36rem the dependencies, checklist, time spent and release; from 48rem the tags and
              project.
              The task window shows everything. */}
          <span className="hidden items-center gap-3 @xl:flex">
            <span className={COLUMN.dependencies}>
              <DependencyBadge
                blockedByOpen={openBlockers(task, byId).length}
                blockingCount={task.blocking.length}
                blockedByPartial={task.blockedByTruncated}
                blockingPartial={task.blockingTruncated}
              />
            </span>
            <span className={COLUMN.checklist}>
              <ChecklistProgress progress={task.checklistProgress} />
            </span>
            <span className={COLUMN.time}>
              <TimeSpent task={task} />
            </span>
            <span className={COLUMN.release}>
              <ReleaseChip release={task.release} />
            </span>
          </span>
          {/* Fixed width from 36rem, so the release column lines up whatever the due date: 108 px fits
              the widest label, an overdue date with its year ("30 Sep 2027", 104 px). */}
          <span className={COLUMN.due}>
            <DueDate task={task} today={today} />
          </span>
          {/* Fixed width, like the due date's. The list's width decides, not the row's: subtasks
              (indented, so narrower) show the column too. */}
          {showDates && (
            <>
              <span className={COLUMN.created}>
                <CreatedAt task={task} today={today} />
              </span>
              {/* Empty until the task starts or is done; the column keeps its width, so the others
                  stay lined up. */}
              <span className={COLUMN.started}>
                <StartedAt task={task} today={today} />
              </span>
              <span className={COLUMN.done}>
                <DoneAt task={task} today={today} />
              </span>
            </>
          )}
          <span className={COLUMN.priority}>
            <PriorityFlag priority={task.priority} />
          </span>
        </span>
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
