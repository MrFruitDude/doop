/**
 * What a person changed about how the app looks, for whoever shares it: the
 * desktop window keeps one appearance for every server it has open
 * (src/lib/sharedAppearance.ts). The theme, colour scheme and panel layout
 * setters call `reportAppearance` on a person's pick, and only then: a value
 * applied from elsewhere is never sent back. Kept free of imports so those
 * modules need nothing else to report.
 */

export interface AppearancePart {
  theme?: string
  scheme?: string
  panels?: string
}

let reporter: ((part: AppearancePart) => void) | null = null

/** Who hears a person's picks: set once by src/lib/sharedAppearance.ts. */
export function setAppearanceReporter(next: ((part: AppearancePart) => void) | null): void {
  reporter = next
}

export function reportAppearance(part: AppearancePart): void {
  reporter?.(part)
}
