declare module 'virtual:frame-runtime' {
  /** The frame runtime (src/frame-runtime/main.ts) built into one classic
   *  script by src/frame-runtime/vitePlugin.ts, for FRAME_BOOTSTRAP to inline. */
  const script: string
  export default script
}

declare module 'virtual:frame-host' {
  /** The script of the document frames are hosted in (src/frame-runtime/host.ts), built the same way, for
   *  FRAME_HOST_DOCUMENT (src/lib/frameHost.ts) to inline. */
  const script: string
  export default script
}
