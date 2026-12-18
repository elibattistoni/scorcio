"use client"

import { openBlockers } from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { useReadyData } from "./DataProvider"
import {
  ChecklistProgress,
  DependencyBadge,
  DueDate,
  PriorityFlag,
  ReleaseChip,
  StatusPill,
  TagChip,
  TimeSpent,
  TypeIcon,
} from "./TaskBits"
import { CopyLinkButton } from "./CopyLinkButton"
import { TaskLink, useTaskHref } from "./TaskLink"

interface TaskRowProps {
  task: Task
  /** Leave out the status pill when the context already says the status (e.g. a chart slice). */
  hideStatus?: boolean
  showProject?: boolean
}

export function TaskRow({ task, hideStatus = false, showProject = false }: TaskRowProps) {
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
      <TaskLink
        taskId={task.id}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-2 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {!hideStatus && <StatusPill status={task.status} />}
        <span className="min-w-0 flex-1 overflow-hidden">
          <span className="flex min-w-0 items-center gap-1.5">
            <TypeIcon type={task.type} />
            <span className="truncate text-sm" title={task.name}>
              {task.name}
            </span>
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
        <CardDetails task={task} byId={byId} today={today} />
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
