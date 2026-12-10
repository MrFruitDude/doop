/* The store's side of the pages kept alive beside the open one (keptPages.ts has the rule and the reasons). */
import { useEffect, useMemo } from 'react'
import { useStoreWithEqualityFn } from 'zustand/traditional'
import { pageFrames } from '../../shared/pages'
import type { Frame } from '../../shared/types'
import { keptPages } from './keptPages'
import { pageReady } from './pages'
import { useStore, type State } from './store'

function keptOf(state: Pick<State, 'canvas' | 'activePageId' | 'pageVisits' | 'keepingPages'>): string[] {
  return state.keepingPages ? keptPages(state.canvas, state.activePageId, state.pageVisits) : []
}

/** The pages kept alive now, read off the store. */
export function currentKeptPages(): string[] {
  return keptOf(useStore.getState())
}

/* `keptPages` walks every frame, and a store read runs on every store update: the answer is kept for the
   canvas, page and visits it was worked out from */
function keptKeySelector(): (state: State) => string {
  let canvas: State['canvas'] = null
  let activePageId: State['activePageId'] = null
  let visits: State['pageVisits'] | null = null
  let keeping: boolean | null = null
  let key = ''
  return (state) => {
    if (
      state.canvas === canvas &&
      state.activePageId === activePageId &&
      state.pageVisits === visits &&
      state.keepingPages === keeping
    )
      return key
    canvas = state.canvas
    activePageId = state.activePageId
    visits = state.pageVisits
    keeping = state.keepingPages
    key = keptOf(state).join('\n')
    return key
  }
}

/** The pages kept alive beside the open one: the same array until the set or its order changes. */
export function useKeptPages(): string[] {
  const selector = useMemo(() => keptKeySelector(), [])
  const key = useStore(selector)
  return useMemo(() => (key ? key.split('\n') : []), [key])
}

/** how long after the last page switch the pages in the background are let go, and how long after the tab
 *  goes out of sight */
export const KEEP_PAGES_FOR_MS = 5 * 60_000
export const KEEP_HIDDEN_PAGES_FOR_MS = 30_000

/** Keeps pages alive in the background only while they are of use: from a page switch (the store's
 *  `setActivePage`), a canvas being opened or the tab coming back into sight, until nothing of the kind has
 *  happened for a while. Mounted by the Stage. */
export function usePagesKeptWhileInUse(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const used = () => {
      clearTimeout(timer)
      useStore.getState().setKeepingPages(true)
      timer = setTimeout(
        () => useStore.getState().setKeepingPages(false),
        document.visibilityState === 'hidden' ? KEEP_HIDDEN_PAGES_FOR_MS : KEEP_PAGES_FOR_MS,
      )
    }
    used()
    const unsubscribe = useStore.subscribe((state, previous) => {
      if (state.activePageId !== previous.activePageId || state.canvas?.id !== previous.canvas?.id) used()
    })
    document.addEventListener('visibilitychange', used)
    return () => {
      clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', used)
      useStore.getState().setKeepingPages(true)
    }
  }, [])
}

const NO_FRAMES: Frame[] = []

function sameFrames(a: Frame[], b: Frame[]): boolean {
  return a === b || (a.length === b.length && a.every((frame, i) => frame === b[i]))
}

/* a store read runs on every store update: the page's frames are filtered out again only when the canvas or
   the pages on their way changed */
function pageFramesSelector(pageId: string): (state: State) => Frame[] {
  let canvas: State['canvas'] = null
  let stalePages: State['stalePages'] | null = null
  let frames = NO_FRAMES
  return (state) => {
    if (state.canvas === canvas && state.stalePages === stalePages) return frames
    canvas = state.canvas
    stalePages = state.stalePages
    frames = state.canvas && pageReady(state, pageId) ? pageFrames(state.canvas, pageId) : NO_FRAMES
    return frames
  }
}

/** One page's frames in paint order, none while the page's HTML is not here (pageReady): the same array until
 *  one of its frames changes, so a change on another page draws nothing of this one. */
export function usePageFrames(pageId: string): Frame[] {
  const selector = useMemo(() => pageFramesSelector(pageId), [pageId])
  return useStoreWithEqualityFn(useStore, selector, sameFrames)
}
