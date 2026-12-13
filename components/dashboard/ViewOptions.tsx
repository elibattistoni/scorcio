"use client"

// How a project's views were left (the List's filters, sort and collapsed rows, the Graph's Show
// closed blockers), kept while the app is open. Each tab of the project page is its own route, so its
// component is unmounted when switching tabs and plain useState would start over each time. The
// store lives in the dashboard layout, which stays mounted across those routes. Not saved between
// launches.

import { createContext, useCallback, useContext, useState } from "react"

type Store = Map<string, unknown>

const ViewOptionsContext = createContext<Store | null>(null)

export function ViewOptionsProvider({ children }: { children: React.ReactNode }) {
  // One Map for the provider's lifetime, changed in place: a change re-renders only the view that set it.
  const [store] = useState<Store>(() => new Map())
  return <ViewOptionsContext.Provider value={store}>{children}</ViewOptionsContext.Provider>
}

/**
 * Like useState, but the value is kept under `key` (e.g. `list:<project id>:filters`) and comes back
 * when the view mounts again. The key is read on mount only: a view that shows another project gets
 * a React key per project (see ProjectPage), so it mounts again. Without a ViewOptionsProvider it is
 * plain useState. Updates take a value, not a function of the previous one.
 */
export function useViewOption<T>(key: string, initial: T): [T, (next: T) => void] {
  const store = useContext(ViewOptionsContext)
  const [value, setValue] = useState<T>(() => (store?.has(key) ? (store.get(key) as T) : initial))
  const set = useCallback(
    (next: T) => {
      store?.set(key, next)
      setValue(next)
    },
    [store, key],
  )
  return [value, set]
}
