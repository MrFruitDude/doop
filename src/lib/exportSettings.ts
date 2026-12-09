import { useSyncExternalStore } from 'react'
import { DEFAULT_EXPORT_SCALE, exportScaleSuffix, parseExportScale } from '../../shared/exportScale'
/** What the Export group's format menu picks. PDF is a whole frame's
 *  (the server prints it), so an element's export reads it as PNG. */
export type ExportPickFormat = 'png' | 'jpg' | 'svg' | 'pdf'

/** The formats a layer inside a frame exports to. */
export type ElementExportFormat = Exclude<ExportPickFormat, 'pdf'>

/** The last export picked: a density and a format, which the
 *  Inspector's Export group and the Export dialogs start from. */
export interface ExportSettings {
  scale: number
  format: ExportPickFormat
  /** the first row's file suffix (Paper's "File suffix"); none when absent */
  suffix?: string
  /** export rows past the first, each a file of its own */
  extra?: ExportRow[]
}

/** One export setting: a file at a density, in a format, its name ending in `suffix`. */
export interface ExportRow {
  scale: number
  format: ExportPickFormat
  suffix: string
}

/* enough for every density of every format; Paper sets no limit, a person never needs more */
export const MAX_EXPORT_ROWS = 8

/* Per browser, like the panel layout: someone who exports 3x posters
   wants 3x next time, on every canvas. */
const EXPORT_SETTINGS_STORAGE_KEY = 'doop:export-settings'

const DEFAULTS: ExportSettings = { scale: DEFAULT_EXPORT_SCALE, format: 'png' }

function isFormat(value: unknown): value is ExportPickFormat {
  return value === 'png' || value === 'jpg' || value === 'svg' || value === 'pdf'
}

/** The format an element's export uses for a pick: a PDF pick, which an
 *  element has no export to, falls back to PNG. */
export function elementFormat(format: ExportPickFormat): ElementExportFormat {
  return format === 'pdf' ? 'png' : format
}

/** A suffix as Paper keeps it: trimmed, runs of spaces as one, and nothing
 *  a file name cannot hold. */
export function cleanSuffix(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/[\\/:*?"<>|]+/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 40)
}

function readRow(raw: unknown): ExportRow[] {
  if (!raw || typeof raw !== 'object') return []
  const row = raw as Partial<Record<keyof ExportRow, unknown>>
  const scale = parseExportScale(row.scale)
  if (scale === null || !isFormat(row.format)) return []
  return [{ scale, format: row.format, suffix: cleanSuffix(row.suffix) }]
}

/** Every export row, the first being the pick the rest of the app shares. */
export function exportRows(settings: ExportSettings): ExportRow[] {
  return [{ scale: settings.scale, format: settings.format, suffix: settings.suffix ?? '' }, ...(settings.extra ?? [])]
}

/** The settings that hold these rows. */
export function settingsOfRows(rows: readonly ExportRow[]): ExportSettings {
  const [first = { ...DEFAULTS, suffix: '' }, ...rest] = rows
  return { scale: first.scale, format: first.format, suffix: first.suffix, extra: rest.slice(0, MAX_EXPORT_ROWS - 1) }
}

/** A row added after `rows`, as Figma and Paper add one: the next density up
 *  in the last row's format, with that density as its suffix. */
export function nextExportRow(rows: readonly ExportRow[]): ExportRow {
  const last = rows[rows.length - 1] ?? { ...DEFAULTS, suffix: '' }
  const scale = Math.min(4, Math.floor(last.scale) + 1)
  return { scale, format: last.format, suffix: exportScaleSuffix(scale) }
}

/** The file one row writes: the base name, then the row's suffix, else the
 *  density the export came out at (`@2x`, none at 1x; none for a vector). */
export function exportFileName(base: string, row: Pick<ExportRow, 'format' | 'suffix'>, scale: number): string {
  const vector = row.format === 'svg' || row.format === 'pdf'
  const suffix = row.suffix || (vector ? '' : exportScaleSuffix(scale))
  return `${base}${suffix}.${row.format}`
}

/** File names made distinct, as a download folder would: a repeat gets ` 2`, ` 3` before its extension. */
export function distinctFileNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const key = name.toLowerCase()
    const count = (seen.get(key) ?? 0) + 1
    seen.set(key, count)
    if (count === 1) return name
    const dot = name.lastIndexOf('.')
    return dot > 0 ? `${name.slice(0, dot)} ${count}${name.slice(dot)}` : `${name} ${count}`
  })
}

/** A stored pick, each field falling back to the default on its own. */
export function readExportSettings(raw: string | null): ExportSettings {
  if (!raw) return DEFAULTS
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof ExportSettings, unknown>>
    const settings: ExportSettings = {
      scale: parseExportScale(parsed.scale) ?? DEFAULTS.scale,
      format: isFormat(parsed.format) ? parsed.format : DEFAULTS.format,
    }
    const suffix = cleanSuffix(parsed.suffix)
    if (suffix) settings.suffix = suffix
    const extra = Array.isArray(parsed.extra) ? parsed.extra.flatMap(readRow).slice(0, MAX_EXPORT_ROWS - 1) : []
    if (extra.length) settings.extra = extra
    return settings
  } catch {
    return DEFAULTS
  }
}

/* A pick storage would not take holds for this session. The snapshot is
   kept per stored string, so React sees one object until the pick changes. */
let unsaved: ExportSettings | null = null
let cached: { raw: string | null; settings: ExportSettings } | null = null
const listeners = new Set<() => void>()

export function getExportSettings(): ExportSettings {
  if (unsaved) return unsaved
  let raw: string | null = null
  try {
    raw = localStorage.getItem(EXPORT_SETTINGS_STORAGE_KEY)
  } catch {
    /* storage unavailable: the default stands */
  }
  if (cached?.raw !== raw) cached = { raw, settings: readExportSettings(raw) }
  return cached.settings
}

export function setExportSettings(patch: Partial<ExportSettings>): void {
  const next = { ...getExportSettings(), ...patch }
  try {
    localStorage.setItem(EXPORT_SETTINGS_STORAGE_KEY, JSON.stringify(next))
    unsaved = null
  } catch {
    unsaved = next
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    if (e.key !== EXPORT_SETTINGS_STORAGE_KEY) return
    unsaved = null
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useExportSettings(): ExportSettings {
  return useSyncExternalStore(subscribe, getExportSettings)
}
