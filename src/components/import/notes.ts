/* Small captions the import flow repeats under its fields. Their arbitrary sizes are legacy chrome, like the
   import files that use them (`LEGACY_CHROME` in eslint.config.js); the component-layer rule only reads .tsx,
   so it never flags this file: move these onto the type scale when those files leave that list. */
export const importNoteCls = 'mt-2.5 text-[11.5px] leading-[1.4] text-ink-faint'
export const errorNoteCls = 'mt-2.5 text-[13px] text-accent-ink'
