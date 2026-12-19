"use client"

// The project's List tab: tasks grouped by status, subtasks nested and collapsible,
// sort by priority, due date or creation date (either way round), filters (status, release, priority,
// type, tags), "hide done" and a search by task name.

import { useMemo, useRef } from "react"
import {
  buildListGroups,
  DEFAULT_DIRECTION,
  NO_FILTERS,
  type ListFilters,
  type SortBy,
  type SortDirection,
} from "@/lib/data/tasks"
import type { Task } from "@/lib/data/types"
import { ListToolbar } from "./ListToolbar"
import { useData } from "./DataProvider"
import { EmptyState, SkeletonRows } from "./Skeleton"
import { StatusPill } from "./TaskBits"
import { ListRow, ListTable } from "./ListRow"
import { ListColumnsProvider, useListColumns } from "./ListColumns"
import styles from "./TaskList.module.css"
import { useViewOption } from "./ViewOptions"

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
        <ListToolbar
          filters={filters}
          setFilters={setFilters}
          sortBy={sortBy}
          setSortBy={setSortBy}
          direction={direction}
          setDirection={setDirection}
        />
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
          <ListTable key={projectId}>
            {groups.map(g => (
              <section key={g.status} aria-labelledby={`group-${g.status.replace(" ", "-")}`}>
                <h2 id={`group-${g.status.replace(" ", "-")}`} className="flex items-center gap-2">
                  <StatusPill compact status={g.status} />
                  <span className="text-xs text-muted tabular-nums">{g.rows.length}</span>
                </h2>
                <ul className={styles.tree}>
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
                          <ul className={styles.children} aria-label={`Subtasks of ${row.task.name}`}>
                            {row.children.map(c => (
                              <li key={c.id}>
                                <ListRow task={c} byId={byId} childTasks={childrenByParent.get(c.id)} />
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
