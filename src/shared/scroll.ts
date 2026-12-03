/**
 * Live scroll state. WRITTEN ONLY by src/camera; everyone else reads it each frame.
 * Mutated in place: never replace the object, never allocate per frame.
 */
export const scrollState = {
  /** 0 at the top of #scroll-root, 1 at the bottom. */
  progress: 0,
  /** Smoothed, signed, normalised scroll speed: about -1..1 (positive = scrolling down). */
  velocity: 0,
  /** Active shot index, 0..5. */
  section: 0,
};
