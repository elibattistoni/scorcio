"use client"

import { useRef, useState } from "react"
import { Select } from "./Select"
import {
  DEFAULT_COLUMNS,
  matchesLayout,
  STARTERS,
  validName,
  type ColumnSettings,
  type NamedLayout,
} from "@/lib/data/list-columns"

interface Props {
  layouts: NamedLayout[]
  saveLayouts: (layouts: NamedLayout[]) => void
  settings: ColumnSettings
  apply: (settings: ColumnSettings) => void
}

const control =
  "min-h-7 pointer-coarse:min-h-11 rounded-md border border-line bg-card px-2 focus-visible:ring-2 focus-visible:ring-blue-500"
const button = control + " enabled:hover:bg-hover disabled:opacity-50"

export function LayoutPicker({ layouts, saveLayouts, settings, apply }: Props) {
  const [pending, setPending] = useState("")
  const current = [...STARTERS, ...layouts].find(layout => matchesLayout(settings, layout.settings))
  const selected = pending || current?.name || ""
  const [action, setAction] = useState<"save" | "rename" | "remove" | null>(null)
  const [draft, setDraft] = useState("")
  const [message, setMessage] = useState("")
  const picker = useRef<HTMLSelectElement>(null)
  const custom = layouts.find(l => l.name === selected)
  const choice = custom ?? STARTERS.find(l => l.name === selected)
  const name = draft.trim()
  const valid = validName(name, action === "rename" ? layouts.filter(l => l !== custom) : layouts)

  function finish(next: string, notice: string) {
    setPending(next)
    setMessage(notice)
    setAction(null)
    picker.current?.focus()
  }

  return (
    <div className="grid gap-1 border-b border-line pb-1.5 text-xs wrap-anywhere">
      <p className="px-1 text-muted">
        Current layout ·{" "}
        <strong className="font-medium text-neutral-900 dark:text-neutral-100">{current?.name ?? "Custom"}</strong>
      </p>
      <div className="flex gap-2">
        <Select
          ref={picker}
          aria-label="List layout"
          className="min-w-0 flex-1 [&>select]:w-full [&>select]:truncate [&>select]:text-xs pointer-coarse:[&>select]:min-h-11"
          value={choice?.name ?? ""}
          onChange={e => finish(e.target.value, "")}
        >
          {!current && <option value="">Custom</option>}
          {layouts.length > 0 && (
            <optgroup label="Saved layouts">
              {layouts.map(l => (
                <option value={l.name} key={l.name}>
                  {l.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Starter layouts">
            {STARTERS.map(l => (
              <option key={l.name}>{l.name}</option>
            ))}
          </optgroup>
        </Select>
        <button
          type="button"
          className={button}
          disabled={!choice || choice === current}
          onClick={() => {
            if (!choice) return
            apply(choice.settings)
            finish("", `Applied ${choice.name} to this project.`)
          }}
        >
          Apply
        </button>
      </div>
      {!action || (action !== "save" && !custom) ? (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className="rounded px-1 py-1 text-link hover:bg-hover pointer-coarse:min-h-11"
            onClick={() => {
              setDraft("")
              setMessage("")
              setAction("save")
            }}
          >
            Save current layout
          </button>
          <button
            type="button"
            className="rounded px-1 py-1 text-link hover:bg-hover disabled:text-muted pointer-coarse:min-h-11"
            disabled={current?.name === "Standard"}
            onClick={() => {
              apply(DEFAULT_COLUMNS)
              finish("", "Reset this project to Standard.")
            }}
          >
            Reset to Standard
          </button>
          {custom && (
            <>
              <button
                type="button"
                className={button}
                onClick={() => {
                  setDraft(custom.name)
                  setMessage("")
                  setAction("rename")
                }}
              >
                Rename
              </button>
              <button
                type="button"
                className={button}
                onClick={() => {
                  setMessage("")
                  setAction("remove")
                }}
              >
                Remove
              </button>
            </>
          )}
        </div>
      ) : (
        <form
          className="grid gap-2"
          onSubmit={e => {
            e.preventDefault()
            if (action === "remove") {
              saveLayouts(layouts.filter(l => l !== custom))
              finish("", `Removed ${selected}. Project settings are unchanged.`)
            } else if (valid) {
              saveLayouts(
                action === "save"
                  ? [...layouts, { name, settings }]
                  : layouts.map(l => (l === custom ? { ...l, name } : l)),
              )
              finish(name, action === "save" ? `Saved ${name}.` : `Renamed to ${name}.`)
            }
          }}
        >
          {action === "remove" ? (
            <p>Remove “{selected}” from saved layouts?</p>
          ) : (
            <>
              <input
                autoFocus
                aria-label="Layout name"
                placeholder="Layout name"
                maxLength={60}
                value={draft}
                className={control + " min-w-0 w-full"}
                onChange={e => setDraft(e.target.value)}
              />
              {name && !valid && <p role="alert">That layout name is taken.</p>}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={button} type="submit" disabled={action !== "remove" && !valid}>
              {action === "remove" ? "Confirm removal" : "Save"}
            </button>
            <button className={button} type="button" onClick={() => finish(selected, "")}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <p className="px-1 text-muted">Saved layouts are copies you can use across projects in this browser.</p>
      <p className="sr-only" role="status">
        {message}
      </p>
    </div>
  )
}
