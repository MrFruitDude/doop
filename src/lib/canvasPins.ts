import { useSyncExternalStore } from 'react'
import { authClient } from './auth'

const listeners = new Set<() => void>()
const fallback = new Map<string, string>()
function subscribe(notify: () => void) {
  listeners.add(notify)
  window.addEventListener('storage', notify)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', notify)
  }
}

function read(key: string) {
  if (fallback.has(key)) return fallback.get(key)!
  try {
    return localStorage.getItem(key) ?? '[]'
  } catch {
    return '[]'
  }
}

function ids(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value)) return [...new Set(value.filter((id): id is string => typeof id === 'string'))]
  } catch {
    /* ignore corrupt preferences */
  }
  return []
}

/** Only ids are saved. Resolve them against the current account's visible canvases. */
export function useCanvasPins() {
  const user = authClient.useSession().data?.user.id
  const key = 'zoop:pins:' + user
  const raw = useSyncExternalStore(subscribe, () => (user ? read(key) : '[]'))
  function toggle(id: string) {
    if (!user) return
    const current = ids(read(key))
    const next = JSON.stringify(current.includes(id) ? current.filter((c) => c !== id) : [id, ...current])
    try {
      localStorage.setItem(key, next)
      fallback.delete(key)
    } catch {
      fallback.set(key, next)
    }
    for (const notify of listeners) notify()
  }
  return { pins: ids(raw), toggle }
}
