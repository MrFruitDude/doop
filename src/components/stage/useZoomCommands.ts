import { useCallback, useEffect, type RefObject } from 'react'
import { useCamera } from '../../lib/camera'
import { MAX_ZOOM, MIN_ZOOM } from '../../lib/layoutZoom'
import { useStore } from '../../lib/store'
import { openCentre, type StageInsets } from '../../lib/viewFit'
import { onViewCommand } from '../../lib/viewMenu'
import { clampZoom, ladderStep, zoomAbout } from '../../lib/wheelCamera'
import type { StageFit } from './useStageFit'

/* zoom to an absolute level pivoting on the middle of the open canvas (the
   stage less what its panels cover): the world point there stays there */
function zoomCentered(el: HTMLElement, next: number, insets: StageInsets) {
  const pivot = openCentre({ width: el.clientWidth, height: el.clientHeight }, insets)
  const vp = useCamera.getState().viewport
  useStore.getState().setViewport(zoomAbout(vp, pivot, clampZoom(next, MIN_ZOOM, MAX_ZOOM)))
}

/** The zoom pill's steps and levels, which the desktop app's View menu runs too. */
export function useZoomCommands(
  ref: RefObject<HTMLDivElement | null>,
  insetsRef: RefObject<StageInsets>,
  { fit, fitSelection }: Pick<StageFit, 'fit' | 'fitSelection'>,
) {
  const zoomTo = useCallback(
    (zoom: number) => {
      if (ref.current) zoomCentered(ref.current, zoom, insetsRef.current)
    },
    [ref, insetsRef],
  )
  /* one step along the zoom ladder, in or out */
  const zoomIn = useCallback(
    () => zoomTo(ladderStep(useCamera.getState().viewport.zoom, 'in', MIN_ZOOM, MAX_ZOOM)),
    [zoomTo],
  )
  const zoomOut = useCallback(
    () => zoomTo(ladderStep(useCamera.getState().viewport.zoom, 'out', MIN_ZOOM, MAX_ZOOM)),
    [zoomTo],
  )
  useEffect(
    () =>
      onViewCommand((command) => {
        if (command === 'zoom-in') zoomIn()
        else if (command === 'zoom-out') zoomOut()
        else if (command === 'zoom-reset') zoomTo(1)
        else if (command === 'zoom-fit') fit()
        else if (command === 'zoom-selection') fitSelection()
      }),
    [zoomIn, zoomOut, zoomTo, fit, fitSelection],
  )
  return { zoomIn, zoomOut, zoomTo }
}
