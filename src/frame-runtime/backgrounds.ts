import type { BackgroundLayers } from '../lib/gradients'

/** A box's background as computed, every layer of it: what the Design
 *  panel's fill list reads (src/lib/gradients.ts `readFills`). */
export function backgroundLayers(cs: CSSStyleDeclaration): BackgroundLayers {
  return {
    color: cs.backgroundColor,
    image: cs.backgroundImage,
    size: cs.backgroundSize,
    position: cs.backgroundPosition,
    repeat: cs.backgroundRepeat,
  }
}
