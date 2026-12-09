import { useEffect, useSyncExternalStore } from 'react'
import type { CustomFont } from '../../shared/fonts'
import { webFontByFamily } from '../../shared/webFonts'
import { css2Axes, sortAxes, type FontAxis } from './typeFeatures'

/**
 * What the Design panel knows of a family's variable axes and OpenType
 * features, as Paper learns them from the font itself. A library family's
 * faces are read by the server (`GET /api/fonts/details`, from the file's
 * `fvar`, `GSUB` and `GPOS`); a hosted (Google Fonts) family's axes are the
 * ranges its css2 spec asks for, and its features are unknown, since the
 * css2 files are subset and Paper says as much ("Google Fonts does not serve
 * font features"). Anything else (a device font, a family the frame loads
 * itself) has no known axes and unknown features.
 */

export interface FamilyDetails {
  axes: FontAxis[]
  /** the feature tags the font has, or null when nobody can say */
  features: string[] | null
}

interface FaceDetails {
  axes: { tag: string; min: number; default: number; max: number }[]
  features: string[]
}

const NONE: FamilyDetails = { axes: [], features: null }

/* one read per face URL for the session: library assets never change */
const faces = new Map<string, FaceDetails | 'loading' | 'failed'>()
const listeners = new Set<() => void>()
/* snapshots per family key, so React sees one object until something lands */
const snapshots = new Map<string, { version: number; value: FamilyDetails }>()
let version = 0

function notify() {
  version += 1
  listeners.forEach((listener) => listener())
}

function load(url: string) {
  if (faces.has(url)) return
  faces.set(url, 'loading')
  fetch(`/api/fonts/details?url=${encodeURIComponent(url)}`, { credentials: 'same-origin' })
    .then((res) => (res.ok ? (res.json() as Promise<FaceDetails>) : Promise.reject(new Error(String(res.status)))))
    .then(
      (details) => faces.set(url, details),
      () => faces.set(url, 'failed'),
    )
    .finally(notify)
}

function facesOf(library: readonly CustomFont[], family: string): CustomFont[] {
  const key = family.trim().toLowerCase()
  return library.filter((font) => font.family.toLowerCase() === key)
}

/** The details of a family, from what has loaded so far. */
function familyDetails(library: readonly CustomFont[], family: string): FamilyDetails {
  const own = facesOf(library, family)
  if (own.length) {
    const read = own.map((font) => faces.get(font.url)).filter((d): d is FaceDetails => typeof d === 'object')
    if (!read.length) return NONE
    const axes = new Map<string, FontAxis>()
    for (const face of read) for (const axis of face.axes) if (!axes.has(axis.tag)) axes.set(axis.tag, axis)
    /* a face that could not be read leaves the list open, not empty */
    const complete = read.length === own.length
    const features = [...new Set(read.flatMap((face) => face.features))]
    return { axes: sortAxes([...axes.values()]), features: complete && features.length ? features : null }
  }
  const web = webFontByFamily(family)
  if (web) return { axes: css2Axes(web.axes).filter((axis) => axis.tag !== 'ital'), features: null }
  return NONE
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A family's axes and features, read as the panel needs them. */
export function useFamilyDetails(library: readonly CustomFont[], family: string): FamilyDetails {
  const urls = facesOf(library, family).map((font) => font.url)
  const urlKey = urls.join('\n')
  useEffect(() => {
    if (urlKey) urlKey.split('\n').forEach(load)
  }, [urlKey])
  const key = `${family.trim().toLowerCase()}\n${urlKey}`
  return useSyncExternalStore(subscribe, () => {
    const kept = snapshots.get(key)
    if (kept && kept.version === version) return kept.value
    const value = familyDetails(library, family)
    /* same content, same object: a refetch elsewhere must not re-render this panel */
    const same = kept && JSON.stringify(kept.value) === JSON.stringify(value)
    const next = { version, value: same ? kept.value : value }
    snapshots.set(key, next)
    return next.value
  })
}
