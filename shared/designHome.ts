/** Where Slack and Linear put the canvases they make for their installer
 *  (`server/workspaces/designHome.ts`). */
export interface DesignHomes {
  /** teams the installer may file a new canvas in */
  teams: { id: string; name: string }[]
  /** whether their personal space is allowed (no team of theirs keeps every canvas) */
  personal: boolean
}

/** An installation's pick, as the Integrations page shows it: the team its
 *  designs go in, or null for the installer's default. */
export interface DesignsStatus extends DesignHomes {
  workspaceId: string | null
}
