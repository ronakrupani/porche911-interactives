/** Read once at startup. */
export const reducedMotion: boolean = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Touch-first or small screens: use lower pixel ratio, fewer particles, cheaper post. */
export const isMobile: boolean =
  window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;
