/**
 * "Hold to rev" state. WRITTEN ONLY by src/overlay (the finale's rev control); read each frame by camera, fx and audio.
 * Mutated in place.
 */
export const revState = {
  /** 0 = idle, 1 = redline. Overlay ramps it up while the control is held and lets it fall when released. */
  amount: 0,
  /** True while the control is held. */
  held: false,
};
