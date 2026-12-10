import { useSyncExternalStore } from 'react'

/* a resolution query matches one value only, so it is asked again for each new one */
function subscribe(onChange: () => void): () => void {
  let query: MediaQueryList | null = null
  const changed = () => {
    arm()
    onChange()
  }
  const arm = () => {
    query?.removeEventListener('change', changed)
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    query.addEventListener('change', changed)
  }
  arm()
  return () => query?.removeEventListener('change', changed)
}

/** The window's device px per CSS px, which changes with the browser's zoom and the screen the window is on. */
export function useDevicePixelRatio(): number {
  return useSyncExternalStore(
    subscribe,
    () => window.devicePixelRatio || 1,
    () => 1,
  )
}
